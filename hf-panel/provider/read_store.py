"""Bounded reads from the sentinel on the machine that owns the session."""
from contextlib import closing
import json
import os
from pathlib import Path
import sqlite3
import sys


def read_store(session_id):
    db = Path(os.getenv("HF_SESSION_SENTINEL_HOME") or Path.home() / ".hf-session-sentinel") / "sentinel.db"
    if not db.is_file():
        return {"state": "missing-store"}
    with closing(sqlite3.connect(db.resolve().as_uri() + "?mode=ro", uri=True, timeout=2)) as con:
        con.row_factory = sqlite3.Row
        tables = {r[0] for r in con.execute("SELECT name FROM sqlite_master WHERE type='table'")}
        def rows(table, fields, limit, clause=""):
            if table not in tables:
                return []
            sql = f"SELECT {fields} FROM {table} WHERE session_id=? {clause} ORDER BY updated_at DESC LIMIT ?"
            return [dict(row) for row in con.execute(sql, (session_id, limit))]
        sessions = rows("sessions", "host,work_id,state,updated_at", 1)
        mems = rows("session_mems", "mem_id,mem_key,text,state,updated_at", 50, "AND state='active'")
        todos = rows("session_todos", "todo_id,text,state,actor,tracker_id,updated_at", 60)
        return {
            "state": "ok" if sessions or mems or todos else "not-found",
            "session": next(iter(sessions), None),
            "memory": mems,
            "todos": todos,
        }


if __name__ == "__main__":
    print(json.dumps(read_store(sys.argv[1]), ensure_ascii=True))
