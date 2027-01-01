# Changelog

## Unreleased

- Computer Use 0.17.11 can check the focused field or spreadsheet cell before typing. It also reports which steps finished before a timeout. Review access when you update. Windows x64 remains an unsigned preview.
- Codewhale for Chrome 0.4.1 checks the active bridge and side panel through the plugin’s read-only `bridge_status` tool. Manual pairing stays in your local terminal.

- Cloudflare Workflow 0.1.1 uses the installed plugin name to locate its offline preflight checker and explains the exit status for typed configs.

- Loop 0.2.0 reports elapsed time and the exit reason across hook restarts. The terminal shows the slash command when you start, check or cancel a run.
- Office 0.2.0 previews a copy and verifies that the original document still matches the preview.
- Web Artifacts Builder 0.2.0 supports optional plain-text credits. Previewing a single file now serves only that file.

- Vercel Workflow 0.1.1 clarifies the optional Vercel connection. The CLI workflow is unchanged.
- Added Notion Workflow 0.1.0 for page search and cited briefs with two read tools.
- Linear Workflow 0.2.0 adds read-only handoffs and checks for stale edits. Upgrades require Codewhale browser sign-in for reviewed plugins. Existing Linear API keys are no longer read.
- GitHub Workflow 0.2.0 adds `/pr brief`, checks the reviewed revision before posting and reports incomplete thread counts. Both GitHub and Linear now expose a fixed list of tools.

- Fixed the WeCom reply checks on Windows and in folders with spaces or a number sign.

- Updated the chat bridges with fixes for group messages, reply delivery, and Markdown formatting, plus newer Feishu and WeCom dependencies.
- The connections catalog grew from 31 services to 1,235, including ClickUp, Datadog, Calendly, Trello and Mailchimp. Each one is run by its vendor and has answered a check that needs no account.
- Services that take a key instead of a sign-in, such as Render, Mistral AI and Semrush, are in the catalog with the page where you make the key and how it is sent.
- Services that take Codewhale's shared client document without promising to name themselves can be signed in to only after each has been checked by itself. 17 are.
- Removed LogBrew from the connections catalog.
