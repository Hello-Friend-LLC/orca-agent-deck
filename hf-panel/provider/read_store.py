"""Read and filter the selected session in its owning host's sentinel store."""
from contextlib import closing
import json
import os
from pathlib import Path
import re
import sqlite3
import sys


FIELDS = {
    "todos": {"title", "state", "owner", "detail"},
    "reports": {"title", "state", "kind", "owner", "detail"},
    "memory": {"title", "state", "owner", "detail"},
}
OPERATORS = {
    "contains": "instr(fold({field}), ?) > 0",
    "notContains": "instr(fold({field}), ?) = 0",
    "is": "fold({field}) = ?",
    "isNot": "fold({field}) != ?",
}


def fold(value):
    return str(value or "").strip().casefold()


def conditions(section, groups):
    """Compile an OR of AND groups with allowlisted columns and bound values."""
    clauses, params = [], []
    for group in groups:
        terms = []
        for rule in group:
            field, op, value = rule["field"], rule["operator"], rule["value"]
            if field not in FIELDS[section] or op not in OPERATORS:
                raise ValueError("unknown filter field or operator")
            terms.append(OPERATORS[op].format(field=field))
            params.append(fold(value))
        if terms:
            clauses.append("(" + " AND ".join(terms) + ")")
    return " OR ".join(clauses) or "1", params


def report_kind(source):
    return source.removesuffix(":owed").rsplit(":", 1)[-1].split(".", 1)[-1].lower().replace("-", " ")


def report_title(text):
    return re.sub(r"^\[(?:open|gap):[^\]\n]+\]\s*", "", text, count=1) or text


def read_store(session_id, query=None):
    db = Path(os.getenv("HF_SESSION_SENTINEL_HOME") or Path.home() / ".hf-session-sentinel") / "sentinel.db"
    if not db.is_file():
        return {"state": "missing-store"}
    with closing(sqlite3.connect(db.resolve().as_uri() + "?mode=ro", uri=True, timeout=2)) as con:
        con.row_factory = sqlite3.Row
        con.create_function("fold", 1, fold, deterministic=True)
        con.create_function("report_kind", 1, report_kind, deterministic=True)
        con.create_function("report_title", 1, report_title, deterministic=True)
        tables = {r[0] for r in con.execute("SELECT name FROM sqlite_master WHERE type='table'")}
        owners = {}

        def columns(table):
            return {r[1] for r in con.execute(f"PRAGMA table_info({table})")}

        def owner(fields):
            return "COALESCE(NULLIF(agent_chain, ''), 'main')" if "agent_chain" in fields else "'main'"

        def records(section, selects, limit, order):
            if not selects:
                return []
            source = " UNION ALL ".join(selects)
            params = [session_id] * len(selects)
            owners[section] = [r[0] for r in con.execute(
                f"SELECT DISTINCT owner FROM ({source}) ORDER BY owner LIMIT 120", params,
            )]
            rules = query["groups"] if query and query["section"] == section else []
            where, values = conditions(section, rules)
            rank = f"ROW_NUMBER() OVER (PARTITION BY owner ORDER BY {order})"
            return [dict(r) for r in con.execute(
                f"SELECT * FROM ({source}) WHERE {where} ORDER BY {rank}, {order} LIMIT ?",
                [*params, *values, limit],
            )]

        session = None
        if "sessions" in tables:
            row = con.execute(
                "SELECT host,work_id,state,updated_at FROM sessions WHERE session_id=? LIMIT 1",
                (session_id,),
            ).fetchone()
            session = dict(row) if row else None

        recent = "updated_at DESC, id"
        todo_sources, report_sources, memory_sources = [], [], []
        if "session_todos" in tables:
            fields = columns("session_todos")
            primary = owner(fields)
            detail = "detail" if "detail" in fields else "NULL"
            phase = "CASE WHEN state='open' THEN COALESCE(NULLIF(phase,''), state) ELSE state END" \
                if "phase" in fields else "state"
            is_report = "COALESCE(source, '') LIKE 'report:%'" if "source" in fields else "0"
            todo_sources.append(
                f"SELECT todo_id AS id,text AS title,{phase} AS state,actor,tracker_id,"
                f"{detail} AS detail,{primary} AS owner,updated_at FROM session_todos "
                f"WHERE session_id=? AND NOT ({is_report})"
            )
            if "source" in fields:
                disposition = "disposition" if "disposition" in fields else "NULL"
                report_sources.append(
                    "SELECT 'todo:'||todo_id AS id,report_kind(source) AS kind,report_title(text) AS title,"
                    f"{disposition} AS detail,CASE WHEN state='open' AND source LIKE '%:owed' "
                    f"AND TRIM(COALESCE({disposition},''))='' THEN 'needs owner' ELSE state END AS state,"
                    f"actor,{primary} AS owner,updated_at FROM session_todos WHERE session_id=? AND {is_report}"
                )
        if "session_reports" in tables:
            report_sources.append(
                "SELECT report_id AS id,REPLACE(kind,'-',' ') AS kind,title,detail,state,actor,"
                f"{owner(columns('session_reports'))} AS owner,updated_at FROM session_reports "
                "WHERE session_id=? AND state='captured'"
            )
        if "session_mems" in tables:
            memory_sources.append(
                "SELECT mem_id AS id,COALESCE(NULLIF(mem_key,''),text) AS title,"
                "CASE WHEN COALESCE(mem_key,'')!='' THEN text END AS detail,state,"
                f"{owner(columns('session_mems'))} AS owner,updated_at FROM session_mems "
                "WHERE session_id=? AND state='active'"
            )
        todos = records("todos", todo_sources, 60, f"(state IN ('open','in_progress','blocked')) DESC, {recent}")
        reports = records("reports", report_sources, 120, f"(state='needs owner') DESC, {recent}")
        memory = records("memory", memory_sources, 50, recent)
        return {
            "state": "ok" if session or any(owners.values()) else "not-found",
            "session": session,
            "memory": memory,
            "todos": todos,
            "reports": reports,
            "owners": owners,
        }


if __name__ == "__main__":
    query = json.loads(sys.argv[2]) if len(sys.argv) > 2 else None
    print(json.dumps(read_store(sys.argv[1], query), ensure_ascii=True))
