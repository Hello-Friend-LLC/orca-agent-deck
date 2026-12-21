from contextlib import closing
import base64
import json
import os
from pathlib import Path
import sqlite3
import subprocess
import sys
import tempfile
import unittest
from unittest.mock import patch
import zlib

from read_store import read_store
from snapshot import REMOTE_COLLECT, lookup, remote_read, send_collector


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
            self.assertEqual([row["id"] for row in actual["memory"]], ["M1"])
            self.assertEqual([row["id"] for row in actual["todos"]], ["T1"])
            self.assertEqual(actual["todos"][0]["owner"], "main")
            self.assertEqual(actual["reports"], [])
            self.assertEqual(read_store("missing")["state"], "not-found")

    def test_reports_have_their_own_limit_and_keep_legacy_tasks_visible(self):
        with tempfile.TemporaryDirectory() as folder, patch.dict(os.environ, {"HF_SESSION_SENTINEL_HOME": folder}):
            with closing(sqlite3.connect(Path(folder) / "sentinel.db")) as con, con:
                con.executescript("""
                    CREATE TABLE session_todos (session_id,todo_id,text,state,actor,tracker_id,updated_at,
                                               source,disposition,detail);
                    INSERT INTO session_todos VALUES
                     ('selected','T1','Check build','open','main',NULL,2,NULL,NULL,'Run the target tests'),
                     ('selected','R1','[open:rollup wi-worker 111] Address the report','open','worker',NULL,99,
                      'report:111:open.rollup:owed',NULL,NULL);
                    CREATE TABLE session_reports (session_id,report_id,kind,title,detail,state,actor,updated_at,agent_chain);
                    INSERT INTO session_reports VALUES
                     ('selected','C1','finding-candidate','Unexpected shutdown','Evidence','captured','main',100,'main/child'),
                     ('selected','C2','observation','Reviewed','','archived','main',101,'main'),
                     ('other','C3','observation','Other session','','captured','main',101,'main');
                    CREATE TABLE session_mems (session_id,mem_id,mem_key,text,state,updated_at,agent_chain);
                    INSERT INTO session_mems VALUES ('selected','M1','context','Keep','active',1,'main/child');
                """)
                con.executemany(
                    "INSERT INTO session_todos VALUES (?,?,'Other report','open','worker',NULL,?,"
                    "'report:111:gap.env',NULL,NULL)",
                    [("selected", f"R{i}", i + 20) for i in range(2, 80)],
                )
            actual = read_store("selected")
            self.assertEqual(actual["state"], "ok")
            self.assertEqual([(row["id"], row["detail"]) for row in actual["todos"]],
                             [("T1", "Run the target tests")])
            self.assertEqual({row["id"]: row["owner"] for row in actual["reports"] if row["id"] in ("C1", "todo:R1")},
                             {"C1": "main/child", "todo:R1": "main"})
            legacy = next(row for row in actual["reports"] if row["id"] == "todo:R1")
            self.assertEqual(legacy["title"], "Address the report")
            self.assertEqual(legacy["state"], "needs owner")
            self.assertEqual(actual["memory"][0]["owner"], "main/child")
            self.assertEqual(len(actual["reports"]), 80)
            result = read_store("selected", {"section": "reports", "groups": [
                [{"field": "owner", "operator": "is", "value": "main/child"}]
            ]})
            self.assertEqual([row["id"] for row in result["reports"]], ["C1"])
            self.assertEqual(result["owners"]["reports"], ["main", "main/child"])

    def test_large_main_backlog_keeps_other_owners_visible(self):
        with tempfile.TemporaryDirectory() as folder, patch.dict(os.environ, {"HF_SESSION_SENTINEL_HOME": folder}):
            with closing(sqlite3.connect(Path(folder) / "sentinel.db")) as con, con:
                con.executescript("""
                    CREATE TABLE session_todos (session_id,todo_id,text,state,actor,tracker_id,updated_at,agent_chain);
                    INSERT INTO session_todos VALUES
                     ('selected','closed','Reviewed','done','child',NULL,99,'main/child'),
                     ('selected','assigned','Review this','open','main',NULL,1,'main/child');
                """)
                con.executemany(
                    "INSERT INTO session_todos VALUES ('selected',?,'Main work','open','main',NULL,?,NULL)",
                    [(f"T{i}", i + 20) for i in range(65)],
                )
            rows = read_store("selected")["todos"]
            self.assertEqual(len(rows), 60)
            self.assertEqual([row["id"] for row in rows if row["owner"] == "main/child"],
                             ["assigned", "closed"])

    def test_filters_compose_and_or_before_limits(self):
        with tempfile.TemporaryDirectory() as folder, patch.dict(os.environ, {"HF_SESSION_SENTINEL_HOME": folder}):
            with closing(sqlite3.connect(Path(folder) / "sentinel.db")) as con, con:
                con.executescript("""
                    CREATE TABLE session_todos (session_id,todo_id,text,state,actor,tracker_id,updated_at,agent_chain);
                    INSERT INTO session_todos VALUES
                      ('selected','old','Review café %','done','main',NULL,1,'main'),
                      ('selected','noise','Review café','open','main',NULL,2,'main'),
                      ('selected','other','Run the suite','open','child',NULL,3,'main/child'),
                      ('different','foreign','Review café %','done','main',NULL,4,'main');
                """)
                con.executemany(
                    "INSERT INTO session_todos VALUES ('selected',?,'New work','open','main',NULL,?,NULL)",
                    [(f"T{i}", i + 20) for i in range(65)],
                )
            query = {"section": "todos", "groups": [
                [{"field": "title", "operator": "contains", "value": "CAFÉ %"},
                 {"field": "state", "operator": "is", "value": "done"}],
                [{"field": "owner", "operator": "is", "value": "main/child"},
                 {"field": "title", "operator": "notContains", "value": "skip"}],
            ]}
            result = read_store("selected", query)
            self.assertEqual({row["id"] for row in result["todos"]}, {"old", "other"})
            query["groups"] = [[{"field": "title", "operator": "contains", "value": "%' OR 1=1"}]]
            result = read_store("selected", query)
            self.assertEqual(result["state"], "ok")
            self.assertEqual(result["todos"], [])

    def test_done_filter_leaves_no_todo_for_a_completed_owner(self):
        with tempfile.TemporaryDirectory() as folder, patch.dict(os.environ, {"HF_SESSION_SENTINEL_HOME": folder}):
            with closing(sqlite3.connect(Path(folder) / "sentinel.db")) as con, con:
                con.executescript("""
                    CREATE TABLE session_todos (session_id,todo_id,text,state,actor,tracker_id,updated_at,agent_chain);
                    INSERT INTO session_todos VALUES
                      ('selected','open','Current work','open','main',NULL,1,'main'),
                      ('selected','finished','Previous work','done','finished',NULL,2,'main/finished');
                    CREATE TABLE session_mems (session_id,mem_id,mem_key,text,state,updated_at,agent_chain);
                    INSERT INTO session_mems VALUES ('selected','M1','context','Keep','active',1,'main/finished');
                """)
            groups = [[{"field": "state", "operator": "isNot", "value": "done"}]]
            todos = read_store("selected", {"section": "todos", "groups": groups})["todos"]
            self.assertEqual([row["owner"] for row in todos], ["main"])
            memory = read_store("selected", {"section": "memory", "groups": groups})["memory"]
            self.assertEqual([row["id"] for row in memory], ["M1"])

    def test_resolver_passes_exact_parameters_and_rejects_unknown_hosts(self):
        def query(statement, params, **kwargs):
            self.assertIn("{chat:String}", statement)
            self.assertEqual(params, {"chat": "chat", "pane": "", "workspace": "", "provider": ""})
            self.assertEqual(kwargs["limit"], 1)
            return {"rows": [["session-1", "known"]]}
        self.assertEqual(lookup("chat", "", "", "", query), ["session-1", "known"])
        registry = {"machines": {"known": {}}}
        self.assertEqual(remote_read("unknown", "session-1", registry), {"state": "unknown-host"})

    def test_linux_collector_uses_python3(self):
        def run(host, argv, timeout, **kwargs):
            self.assertEqual(argv[:5], ["python3", "-B", "-c", REMOTE_COLLECT, ""])
            self.assertFalse(kwargs["mutating"])
            return 0, '{"state":"ok"}', "", ""
        registry = {"machines": {"linux-agent": {"platform": "linux"}}}
        self.assertEqual(send_collector(run, "linux-agent", "session", "payload" * 500, registry), {"state": "ok"})

    def test_ssh_payload_chunks_reassemble_and_leave_no_scratch_file(self):
        with tempfile.TemporaryDirectory() as folder:
            env = {**os.environ, "TMP": folder, "TEMP": folder, "TMPDIR": folder}
            source = "import json,sys;print(json.dumps({'session':sys.argv[1],'size':len(sys.argv[2])}))"
            payload = base64.b64encode(zlib.compress(json.dumps([source, "x" * 4200]).encode(), 0)).decode()
            calls = []

            def run_local(host, args, timeout, *, registry, mutating):
                calls.append(args[3])
                out = subprocess.run([sys.executable, *args[1:]], env=env, capture_output=True,
                                     text=True, timeout=timeout)
                return out.returncode, out.stdout, out.stderr, "test"

            self.assertEqual(send_collector(run_local, "host", "s1", payload, {}),
                             {"session": "s1", "size": 4200})
            self.assertGreater(len(calls), 1)
            self.assertEqual(list(Path(folder).iterdir()), [])

            def fail_collect(host, args, timeout, *, registry, mutating):
                if args[3] == REMOTE_COLLECT:
                    return 1, "", "failed", "test"
                return run_local(host, args, timeout, registry=registry, mutating=mutating)

            self.assertEqual(send_collector(fail_collect, "host", "s1", payload, {}),
                             {"state": "remote-unavailable"})
            self.assertEqual(list(Path(folder).iterdir()), [])


if __name__ == "__main__":
    unittest.main()
