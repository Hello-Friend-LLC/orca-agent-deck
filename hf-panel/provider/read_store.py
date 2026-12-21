"""Bounded reads from the sentinel on the machine that owns the session."""
from contextlib import closing
import json
import os
from pathlib import Path
import re
import sqlite3
import sys


def report_from_todo(row):
    """Read the sentinel's report:<dispatch>:<kind>.<class>[:owed] contract."""
    source = row["source"]
    owed = source.endswith(":owed")
    tag = source.removesuffix(":owed").rsplit(":", 1)[-1].split(".", 1)[-1]
    title = re.sub(r"^\[(?:open|gap):[^\]\n]+\]\s*", "", row["text"], count=1)
    return {
        "report_id": "todo:" + row["todo_id"],
        "kind": "rollup" if tag == "rollup" else tag.lower(),
        "title": title or row["text"],
        "detail": row["disposition"],
        "state": "needs owner" if owed and row["state"] == "open" and not (row["disposition"] or "").strip()
        else row["state"],
        "actor": row["actor"],
    }


def read_store(session_id):
    db = Path(os.getenv("HF_SESSION_SENTINEL_HOME") or Path.home() / ".hf-session-sentinel") / "sentinel.db"
    if not db.is_file():
        return {"state": "missing-store"}
    with closing(sqlite3.connect(db.resolve().as_uri() + "?mode=ro", uri=True, timeout=2)) as con:
        con.row_factory = sqlite3.Row
        tables = {r[0] for r in con.execute("SELECT name FROM sqlite_master WHERE type='table'")}
        def rows(table, fields, limit, clause="", order="updated_at DESC"):
            if table not in tables:
                return []
            sql = f"SELECT {fields} FROM {table} WHERE session_id=? {clause} ORDER BY {order} LIMIT ?"
            return [dict(row) for row in con.execute(sql, (session_id, limit))]
        sessions = rows("sessions", "host,work_id,state,updated_at", 1)
        mems = rows("session_mems", "mem_id,mem_key,text,state,updated_at", 50, "AND state='active'")
        columns = {r[1] for r in con.execute("PRAGMA table_info(session_todos)")}
        report_filter = "COALESCE(source, '') LIKE 'report:%'"
        order = "(state='open') DESC, updated_at DESC, todo_id"
        todo_detail = "detail" if "detail" in columns else "NULL AS detail"
        owner = "COALESCE(NULLIF(agent_chain, ''), 'main')" if "agent_chain" in columns else "'main'"
        # Sample each owner's most relevant rows before one backlog can use the shared limit.
        todo_order = f"ROW_NUMBER() OVER (PARTITION BY {owner} ORDER BY {order}), {order}"
        todos = rows(
            "session_todos", f"todo_id,text,state,actor,tracker_id,{todo_detail},{owner} AS agent_chain", 60,
            f"AND NOT ({report_filter})" if "source" in columns else "", todo_order,
        )
        reports = rows(
            "session_reports", "report_id,kind,title,detail,state,actor", 60,
            "AND state='captured'", "updated_at DESC, report_id",
        )
        if "source" in columns:
            disposition = "disposition" if "disposition" in columns else "NULL AS disposition"
            reports.extend(report_from_todo(row) for row in rows(
                "session_todos", f"todo_id,text,state,actor,source,{disposition}", 60,
                f"AND {report_filter}", order,
            ))
        return {
            "state": "ok" if sessions or mems or todos or reports else "not-found",
            "session": next(iter(sessions), None),
            "memory": mems,
            "todos": todos,
            "reports": reports,
        }


if __name__ == "__main__":
    print(json.dumps(read_store(sys.argv[1]), ensure_ascii=True))
