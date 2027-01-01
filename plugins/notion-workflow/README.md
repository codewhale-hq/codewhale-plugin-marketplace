# Notion

Find the right page before reading it. The brief links decisions, owners,
deadlines and unanswered questions to the page that supports them.

| Try this | Expected result |
| --- | --- |
| `/notion find launch checklist` | Up to five matching page links in the selected workspace. No page opened. |
| `/notion brief "Launch checklist"` | A choice if the title is ambiguous. Otherwise a cited brief of one page. |
| `/notion brief <Notion page URL>` | A brief from that page without a workspace search. Partial content is marked. |

## Set up

Use a Codewhale build with browser sign-in for reviewed plugin MCP servers.
Keep one Notion server enabled per workspace to avoid duplicate tools.

1. Install the package with `/plugin install <path-or-catalog>` and inspect
   `/plugin show notion-workflow`. Expect one remote at
   [Notion's official endpoint](https://developers.notion.com/guides/mcp/get-started-with-mcp),
   `https://mcp.notion.com/mcp`, and network access to `mcp.notion.com`.
2. After review use `/plugin trust notion-workflow <review-token>` and
   `/plugin enable notion-workflow`. In the same workspace run
   `codewhale mcp list` and confirm `plugin-15-notion-workflow-notion`.
3. Run `codewhale mcp login plugin-15-notion-workflow-notion`. Check the
   workspace and requested permissions in the browser before granting access.
   Codewhale handles sign-in and credential storage.
4. Try `/notion brief` with a page you can already open. Check that the
   page link matches your selection and the brief cites real headings.

## Access and recovery

The tool filter permits only `notion-search` and `notion-fetch`. Queries and
page identifiers go to Notion. Page text comes back to the session. The
workflow never edits pages or follows links in them. The provider grant
may cover more actions than the two tools exposed here.

For a 401 or a changed or re-enabled plugin, repeat sign-in. For denied
access, check the workspace and page sharing. If the login command cannot
find the server, check the review, enablement and Codewhale version.
Never paste credentials into chat.

Before disabling the plugin, use `codewhale mcp logout plugin-15-notion-workflow-notion`
in that workspace to remove local access. Revoke the grant in Notion to
end provider access. Offline checks cover packaging and tool restrictions.
Live sign-in and page access depend on your account.

MIT license.
