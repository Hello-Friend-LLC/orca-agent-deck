import json
import os
from pathlib import Path
import sqlite3
import tempfile
import unittest
from unittest.mock import patch

from read_store import read_store
from snapshot import lookup, remote_read


class ProviderTests(unittest.TestCase):
    def test_reads_only_the_selected_session(self):
        with tempfile.TemporaryDirectory() as folder, patch.dict(os.environ, {"HF_SESSION_SENTINEL_HOME": folder}):
            self.assertEqual(read_store("selected")["state"], "missing-store")
            db = Path(folder) / "sentinel.db"
            con = sqlite3.connect(db)
            try:
                con.executescript("""
                    CREATE TABLE sessions (session_id,host,work_id,state,updated_at);
                    INSERT INTO sessions VALUES ('selected','owner','WI-99','active',2);
                    CREATE TABLE session_mems (session_id,mem_id,mem_key,text,state,updated_at);
                    INSERT INTO session_mems VALUES ('selected','M1','context','Keep','active',1);
                    INSERT INTO session_mems VALUES ('selected','M2','old','Dropped','dropped',3);
                    INSERT INTO session_mems VALUES ('other','M3','context','Private','active',4);
                    CREATE TABLE session_todos (session_id,todo_id,text,state,actor,tracker_id,updated_at);
                    INSERT INTO session_todos VALUES ('selected','T1','Check build','open','main',NULL,2);
                    INSERT INTO session_todos VALUES ('other','T2','Other session','open','main',NULL,4);
                """)
            finally:
                con.close()
            actual = read_store("selected")
            self.assertEqual(actual["state"], "ok")
            self.assertEqual([row["mem_id"] for row in actual["memory"]], ["M1"])
            self.assertEqual([row["todo_id"] for row in actual["todos"]], ["T1"])
            self.assertEqual(read_store("missing")["state"], "not-found")

    def test_resolver_passes_exact_parameters_and_only_runs_on_known_hosts(self):
        def query(statement, params, **kwargs):
            self.assertIn("{chat:String}", statement)
            self.assertEqual(params, {"chat": "chat", "pane": "", "workspace": "", "provider": ""})
            self.assertEqual(kwargs["limit"], 1)
            return {"rows": [["session-1", "known"]]}
        self.assertEqual(lookup("chat", "", "", "", query), ["session-1", "known"])
        calls = []

        def run_on(host, argv, timeout, registry):
            calls.append((host, argv[-1], timeout))
            self.assertEqual(argv[:2], ["python", "-c"])
            return 0, json.dumps({"state": "ok"}), "", "ssh"
        registry = {"machines": {"known": {}}}
        self.assertEqual(remote_read("unknown", "session-1", run_on, registry), {"state": "unknown-host"})
        self.assertEqual(remote_read("known", "session-1", run_on, registry), {"state": "ok"})
        self.assertEqual(calls, [("known", "session-1", 7)])


if __name__ == "__main__":
    unittest.main()
