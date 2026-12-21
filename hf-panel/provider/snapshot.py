"""Resolve exact Orca identities against existing HF telemetry and read their owning store."""
import base64
import hashlib
import json
import os
from pathlib import Path
import re
import sys
import time
from uuid import uuid4
import zlib

from read_store import read_store


def automation_root():
    explicit = os.environ.get("HF_AUTOMATION_ROOT")
    git_root = os.environ.get("HF_GIT_ROOT")
    candidates = [
        explicit,
        Path(git_root) / "claude-plugin-hf-automation" if git_root else None,
        Path.home() / "git" / "claude-plugin-hf-automation",
        Path("E:/git/claude-plugin-hf-automation"),
        Path("U:/hf-fleet/git/claude-plugin-hf-automation"),
    ]
    return next((Path(root) for root in candidates if root and
                 (Path(root) / "tools/wi-helpers/telemetry_query.py").is_file()), None)


def lookup(orca_id, pane, workspace, provider_id, query):
    # Pane ids can repeat across hosts. Prefer a native chat or provider identity, and require
    # both keys before using a terminal pane fallback.
    sql = """
        SELECT session_id, attrs['host'] FROM v_events
        WHERE event='hf.orca_session' AND ts > now() - INTERVAL 30 DAY
          AND (({provider:String} != '' AND session_id={provider:String})
            OR ({chat:String} != '' AND attrs['orca_session_id']={chat:String})
            OR ({pane:String} != '' AND {workspace:String} != ''
                AND attrs['pane_key']={pane:String} AND attrs['worktree_id']={workspace:String}
                AND ({chat:String}='' OR attrs['orca_session_id']=''
                     OR attrs['orca_session_id']={chat:String})))
        ORDER BY (session_id={provider:String}) DESC,
                 (attrs['orca_session_id']={chat:String} AND {chat:String}!='') DESC, ts DESC
    """
    result = query(sql, {"chat": orca_id, "pane": pane, "workspace": workspace,
                         "provider": provider_id}, limit=1, timeout=4)
    return next(iter(result["rows"]), None)


def remote_read(host, session_id, registry, query=None):
    if host not in registry.get("machines", {}):
        return {"state": "unknown-host"}

    from supervisor.remote_exec import run_on

    source = Path(__file__).with_name("read_store.py").read_text(encoding="utf-8")
    raw = json.dumps([source, json.dumps(query, ensure_ascii=False)], ensure_ascii=False).encode("utf-8")
    payload = base64.b64encode(zlib.compress(raw, 9)).decode("ascii")
    return send_collector(run_on, host, session_id, payload, registry)


# SSH on Windows limits the encoded command line. Keep each invocation below it
# and delete the unique scratch payload before executing the read-only collector.
REMOTE_CHUNK_SIZE = 2100
REMOTE_PATH = (
    "import sys,tempfile;from pathlib import Path;"
    "p=Path(tempfile.gettempdir())/('hf-workspace-'+sys.argv[1]+'.payload');"
)
REMOTE_COLLECT = (
    REMOTE_PATH + "import base64,hashlib,json,zlib;"
    "prefix=p.read_text(encoding='ascii') if sys.argv[1] else '';"
    "p.unlink() if sys.argv[1] else None;"
    "packed=(prefix+sys.argv[2]).encode('ascii')\n"
    "if hashlib.sha256(packed).hexdigest()!=sys.argv[4]:raise ValueError('collector transfer mismatch')\n"
    "source,query=json.loads(zlib.decompress(base64.b64decode(packed)));"
    "sys.argv=[sys.argv[0],sys.argv[3],query];exec(source)"
)
REMOTE_STAGE = REMOTE_PATH + "f=p.open(sys.argv[3],encoding='ascii');f.write(sys.argv[2]);f.close()"
REMOTE_CLEAN = REMOTE_PATH + "p.unlink(missing_ok=True)"


def send_collector(run_on, host, session_id, payload, registry):
    platform = registry.get("machines", {}).get(host, {}).get("platform") or "windows"
    windows = platform.lower() == "windows"
    python = "python" if windows else "python3"
    chunks = (
        [payload[i:i + REMOTE_CHUNK_SIZE] for i in range(0, len(payload), REMOTE_CHUNK_SIZE)]
        if windows else [payload]
    )
    token = uuid4().hex if len(chunks) > 1 else ""
    deadline = time.monotonic() + 7

    def run(code, args, timeout=None):
        remaining = deadline - time.monotonic() if timeout is None else timeout
        if remaining <= 0:
            return (124, "", "", "")
        return run_on(
            host, [python, "-B", "-c", code, *args], remaining,
            registry=registry, mutating=bool(token),
        )

    staged = False
    try:
        for index, chunk in enumerate(chunks[:-1]):
            staged = True
            code, _, _, _ = run(REMOTE_STAGE, [token, chunk, "a" if index else "x"])
            if code:
                return {"state": "remote-unavailable"}
        digest = hashlib.sha256(payload.encode("ascii")).hexdigest()
        code, out, _, _ = run(REMOTE_COLLECT, [token, chunks[-1], session_id, digest])
        if code:
            return {"state": "remote-unavailable"}
        staged = False
        return json.loads(out)
    finally:
        if staged:
            run(REMOTE_CLEAN, [token], timeout=1.5)


def identifier(data, key):
    value = data.get(key)
    return value if isinstance(value, str) and len(value) <= 1024 else ""


def snapshot(data):
    provider_id = identifier(data, "providerId")
    chat = identifier(data, "orcaId")
    pane = identifier(data, "paneKey")
    workspace = identifier(data, "workspaceKey")
    query = data.get("filter")
    if provider_id and data.get("local") is True:
        local = read_store(provider_id, query)
        if local["state"] == "ok":
            return local
    root = automation_root()
    if root is None:
        return {"state": "tools-unavailable"}
    if not (provider_id or chat or (pane and workspace)):
        return {"state": "not-linked"}
    for relative in ("tools/wi-helpers", "tools/tracked-work"):
        sys.path.insert(0, str(root / relative))
    from telemetry_query import run_query
    import hf_machine

    target = lookup(chat, pane, workspace, provider_id, run_query)
    if not target:
        return {"state": "not-linked"}
    session_id, host = target
    if not isinstance(session_id, str) or not re.fullmatch(r"[a-zA-Z0-9_.:-]{1,160}", session_id):
        return {"state": "not-linked"}
    if not host:
        return {"state": "unknown-host"}
    registry = hf_machine.load_registry()
    host = next((key for key in registry.get("machines", {}) if key.casefold() == host.casefold()), host)
    if hf_machine.same_machine(host, hf_machine.this_machine()):
        return read_store(session_id, query)
    return remote_read(host, session_id, registry, query)


if __name__ == "__main__":
    try:
        result = snapshot(json.loads(sys.argv[1]))
    except Exception:
        result = {"state": "unavailable"}
    print(json.dumps(result, ensure_ascii=True))
