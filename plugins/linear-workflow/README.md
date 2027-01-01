# Linear

Triage the issue queue, claim work without colliding with a teammate, and draft
evidence-based status updates, using Linear's official remote MCP server.
Changes to Linear are stated before they are made.

| Job | Try this | Result |
| --- | --- | --- |
| Triage a queue | `/linear triage ENG` | A table of proposed priority, labels and duplicates; applied only to rows you confirm |
| See your work | `/linear mine` | Your open issues by priority with status and last update |
| Hand off an issue | `/linear handoff ENG-123` | Read-only brief with owner, delegate, blockers and next action |
| Claim an issue | `/linear claim ENG-123` | Checks owner, status and blockers, then assigns you and moves it to the team's started state |
| Status update | `/linear status "Project name"` | A draft with shipped, in progress, blocked and a health value with the rule that set it; posted only after you approve |

## Set up or upgrade from 0.1.0

Version 0.2.0 replaces `LINEAR_API_KEY` with Codewhale browser sign-in.
It needs a Codewhale build that supports sign-in for reviewed plugin MCP
servers. Previous keys are neither used nor migrated. Check any other uses
of a key before retiring it. Avoid enabling a separate Linear connection
alongside the plugin.

1. Install with `/plugin install <path-or-catalog>`. Check `/plugin show linear-workflow`
   for one remote at [Linear's official endpoint](https://linear.app/docs/mcp),
   `https://mcp.linear.app/mcp`, and the network host `mcp.linear.app`.
2. After review use `/plugin trust linear-workflow <review-token>` then
   `/plugin enable linear-workflow`. In the same workspace run
   `codewhale mcp list` and check for `plugin-15-linear-workflow-linear`.
3. Run `codewhale mcp login plugin-15-linear-workflow-linear`. Confirm the
   account, workspace and requested permissions in the browser. Codewhale
   handles sign-in and credential storage.
4. Try `/linear mine` and compare an open issue with Linear. If the list is
   empty, try a handoff with a known issue ID.

## Access and recovery

The tool filter limits reads to issues, projects, comments, updates and
team metadata. Only `save_issue`, `save_comment` and `save_status_update`
can write. The provider may grant more access. Review tool requests.
Changes to mirrored issues may appear in a public tracker.

The skills check ownership, delegate, status and approved fields again
before writing. They verify each result and report uncertain outcomes.
These checks cannot lock an issue against concurrent changes.

If sign-in expires, the plugin changes or you disable and re-enable it,
sign in again. If the server is missing, check the version, review and
enablement. For a denied action, check Linear permissions and keep the
draft in chat. Never paste credentials into chat.

Use `codewhale mcp logout plugin-15-linear-workflow-linear` in the same
workspace before disabling. Revoke the grant in Linear to end provider
access. Offline tests check the package and tool filter. Live sign-in,
tool availability and issue changes depend on your account.

MIT license.
