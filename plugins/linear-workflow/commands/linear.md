---
description: Triage the Linear queue, prepare a handoff, claim an issue or draft a status update
usage: /linear [triage <team> | mine | handoff <issue-id> | claim <issue-id> | status <project>]
---

$ARGUMENTS

Use the Linear MCP tools contributed by this plugin. Check the tool list and
argument schemas before calling them. Keep reads in the selected workspace.
Follow the matching workflow.

- `triage <team>` uses `linear-workflow:issue-triage`. List the queue and present
  proposed changes in a table. Change nothing until the user confirms rows.
- `mine` (or no argument) lists open issues assigned to me
  (`list_issues` with assignee `"me"`), ordered by priority, with status and
  last update. Read-only.
- `handoff <issue-id>` uses `linear-workflow:issue-triage` for a read-only
  brief of current owner, delegate, blockers and next action. Do not claim it.
- `claim <issue-id>` runs the claim steps in `linear-workflow:issue-triage`.
  Stop and report if someone else owns the issue or it is already started.
- `status <project>` uses `linear-workflow:status-update` to draft in chat.
  Post it only after the user approves the text.

Recheck the target and approved fields immediately before each shared change.
If they changed, stop and show the difference.
For missing tools or expired sign-in, follow the recovery steps in
`linear-workflow:issue-triage` and stop. Never print or request credentials.
