"""Resolve exact Orca identities against existing HF telemetry and read their owning store."""
import base64
import json
import os
from pathlib import Path
import re
import sys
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
            OR ({chat:String}='' AND {pane:String} != '' AND {workspace:String} != ''
                AND attrs['pane_key']={pane:String} AND attrs['worktree_id']={workspace:String}))
        ORDER BY (session_id={provider:String}) DESC, ts DESC
    """
    result = query(sql, {"chat": orca_id, "pane": pane, "workspace": workspace,
                         "provider": provider_id}, limit=1, timeout=4)
    return next(iter(result["rows"]), None)


def remote_read(host, session_id, run_on, registry):
    if host not in registry.get("machines", {}):
        return {"state": "unknown-host"}
    # Send the shipped, read-only collector inline so no collector or service has to be
    # installed on the session host. Its only argument is the exact, validated session ID.
    source = Path(__file__).with_name("read_store.py").read_bytes()
    blob = base64.b64encode(zlib.compress(source)).decode("ascii")
    loader = f"import base64,zlib;exec(zlib.decompress(base64.b64decode('{blob}')))"
    code, out, _, _ = run_on(host, ["python", "-c", loader, session_id], 7, registry=registry)
    return json.loads(out) if code == 0 else {"state": "remote-unavailable"}


def identifier(data, key):
    value = data.get(key)
    return value if isinstance(value, str) and len(value) <= 1024 else ""


def snapshot(data):
    provider_id = identifier(data, "providerId")
    chat = identifier(data, "orcaId")
    pane = identifier(data, "paneKey")
    workspace = identifier(data, "workspaceKey")
    if provider_id and data.get("local") is True:
        local = read_store(provider_id)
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
        return read_store(session_id)
    from supervisor.remote_exec import run_on
    return remote_read(host, session_id, run_on, registry)


if __name__ == "__main__":
    try:
        result = snapshot(json.loads(sys.argv[1]))
    except Exception:
        result = {"state": "unavailable"}
    print(json.dumps(result, ensure_ascii=True))
