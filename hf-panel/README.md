# HF Workspace for Orca

HF Workspace is an independent Orca sidebar for HF session metadata, memory,
todos, reports, and sub-agents. Open it from Orca's panel picker or the HF Workspace
palette command. The Stream Deck shortcut opens the same sidebar.

The session selector follows the current workspace and chat by default. It can
also stay on a selected session while you work within the same workspace.
The panel displays the HF work-item ID when the session is linked. Orca reports
the sub-agent rows. The sidebar treats session content as display text.

**Todos**, **Reports**, and **Memory** group records by their main agent or
sub-agent owner. Expand a group to see its records, then expand a row for the
original text or evidence.
**Reports** shows observations, finding candidates, and handoffs from the local
session report store, including sessions without a work item. It also shows
older worker report rows and their ownership status. Capture an ad hoc report
with `tools/session_sentinel/session_report.py add` on the session's host.
Review candidates at session closeout and file a tracker finding explicitly
when it warrants a durable record across sessions.

Use **Filters** to add conditions and apply them to the selected tab. Conditions
within a group must all match. Add an OR group to match a different set of
conditions. Applied filters are saved by tab on the desktop, including a filter
you clear. Record filters search the selected session before the display
limit. Todos, Reports, and Memory start with **Status is not Done**. An owner
group appears when it has matching records. Sub-agents starts with
**Activity is Active**. **Reset** restores the selected tab's defaults.

The worker uses Python 3 and the existing HF automation checkout to link an
Orca session to its sentinel records. A local provider ID can resolve directly
in the local store. For a paired session, HF's existing identity telemetry
identifies the owner. The worker reads that host through the configured fleet
SSH transport. It opens SQLite in read-only mode and uses the existing SSH
credentials. When the identity or host is unavailable, the sidebar reports
which data is missing.

If the desktop can't find the checkout, set `HF_AUTOMATION_ROOT` to its path
before starting Orca. For a custom Python location set `HF_PANEL_PYTHON`.

## Build and check

Run these from the fork root with Orca 1.4.314 or newer.

```sh
orca plugin types hf-panel --json
pnpm hf:build
pnpm exec tsc -p hf-panel
orca plugin validate hf-panel --json
orca plugin test hf-panel --json
orca plugin check hf-panel --json
python -m unittest discover -s hf-panel/provider
```

The local installable folder needs `orca-plugin.json`,
`src/panel.tsx`, `src/worker.mjs`, and the two provider files.
A new section supplies an ID, a tab label, display rows, and an empty-state
message through the worker's existing snapshot response. The panel renders
sections from that response.
