<img src="assets/codewhale.png" alt="Codewhale" width="96" />

# Codewhale extensions

A home for useful Codewhale plugins, skills, connections, and chat integrations.
Each extension should help someone complete a real task and explain how to tell
whether it worked.

Read the repository's [source-sealed wiki](whalewiki/INDEX.md), or build its
offline reader with `node plugins/whalewiki/scripts/whalewiki.mjs export` and
open `whalewiki/whalewiki.html`. Run `npm run check:wiki` to check its evidence.

## Choose what you need

| Job | Start here | What is available |
| --- | --- | --- |
| Understand a repo and find where to change it | [WhaleWiki](plugins/whalewiki/README.md) | Cited explanations, documentation impact lookup, six read tools and an offline reader |
| Work in the Chrome tab you are looking at | [Codewhale for Chrome](plugins/chromewhale/README.md) | A side panel and `page_*` tools for selected tabs and frames in your own browser and sessions, gated per site. Load the bundled extension unpacked |
| Operate a computer | [Computer Use](https://codewhale.net/computer-use) | Independently released `computer-use` plugin for macOS and Windows app control, background window capture, and live MCP App viewport. Install the native Mac or Windows helper for permissions and Pause, Stop and Revoke controls. [Source and platform support](https://github.com/codewhale-hq/codewhale-cu-plugin) |
| Connect a service | [Connections](docs/CONNECTIONS.md) | One catalog ([`connections/catalog.json`](connections/catalog.json)) of 1,235 remote MCP servers run by the vendors themselves, in 19 categories: Stripe, Linear, Notion, Figma, GitHub, Airtable, Canva, GitLab, monday.com, Vercel, Zapier, ElevenLabs, ClickUp, Datadog, Calendly and many more. Each entry's status comes from a recorded check, and `npm run connections -- list` searches them |
| Build and deploy on Cloudflare | [Cloudflare Workflow](plugins/cloudflare-workflow/README.md) | Workers, KV, R2, D1, Durable Objects and Pages-to-Workers skills, an offline `/cloudflare-preflight` config check, and a deploy that waits for your approval. Pair with the `cloudflare` and `cloudflare-docs` connectors |
| Deploy to Vercel | [Vercel workflow](plugins/vercel-workflow/README.md) | Deploy (preview or production) only after you approve, environment variables, logs, Next.js config and an offline `/vercel-preflight`. Uses your own Vercel CLI login; no MCP server |
| Make a deck, spreadsheet, report or data analysis | [Office](plugins/office/README.md) | Real .pptx, .xlsx and .docx files built with Node alone, CSV profiles, pivots and charts, and a read-only preview that verifies the source stayed unchanged |
| Add workflows to an agent | [40 skills, organized by task](skills/README.md) | Coding, research, documents, DSH plugin authoring, email and calendar; synced cleanly from Core (`codewhale-skills`) |
| Add optional lifestyle & media workflows | [Everyday skills](plugins/everyday-skills/README.md) | Opt-in pack for `flights`, `shopping`, `money`, `photos`, `spotify`, `tts`, `podcast` and `image-search` (`everyday-skills`), kept out of Core's default prompt budget |
| Use vetted DeepSeek Harness (DSH) plugins | [DSH Market Index](dsh/index.json) | 17 pinned Tier 1 DSH plugins in `marketplace.json` (`dsh-agency-agents`, `dsh-agent-teams`, `dsh-automation`, `dsh-btw`, `dsh-code-review`, `dsh-context`, `dsh-cost-meter`, `dsh-genui`, `dsh-git-graph`, `dsh-image-gen`, `dsh-mnemon`, `dsh-modlens`, `dsh-modsearch`, `dsh-skill-explorer`, `dsh-skills-manager`, `dsh-task-board`, `dsh-univer-office`), plus 25 admitted packages in DSH format v1 |
| Review a diff, branch or PR | [Review toolkit](plugins/review-toolkit/README.md) | Six read-only specialist reviewers and `/review-pr`, which runs them in parallel and merges one ranked report |
| Keep working until a task is done | [Loop](plugins/loop/README.md) | `/loop` re-prompts the session with a hard iteration cap, a completion phrase, `/loop-status` with elapsed time and `/cancel-loop`. macOS and Linux; needs `[control_socket] enabled = true` |
| Review a user interface | [Design review](plugins/design-review/README.md) | Design critique, WCAG accessibility audit with a static scanner and contrast calculator, and UX copy review |
| Build a single-page web artifact | [Web artifacts builder](plugins/web-artifacts-builder/README.md) | Build one self-contained HTML file, add a credit if requested and preview just that file on loopback |
| Work with GitHub pull requests and issues | [GitHub workflow](plugins/github-workflow/README.md) | Review a specific revision or check open threads with `/pr brief`. Bring a GitHub token and approve posts |
| Work with Linear issues | [Linear workflow](plugins/linear-workflow/README.md) | Sign in through Codewhale for handoffs, triage and status drafts. Check ownership before claiming work |
| Brief a Notion page | [Notion workflow](plugins/notion-workflow/README.md) | Find pages and cite decisions, owners and deadlines. Codewhale handles sign-in and exposes only search and fetch tools |
| See how each way of adding a plugin works | [Sample plugins](plugins/samples/README.md) | Reference fixtures for native extensions (`hello-extension`), DSH packages and Claude-format bundles (kept out of the public catalog) |
| Use Telegram, WeChat, WeCom or Feishu | [Chat integrations](integrations/README.md) | Existing Core bridges, packaged here with source provenance |
| Receive Slack mentions or Linear webhooks | [Webhook bridge](integrations/webhook-bridge/README.md) | Signed, allowlisted intake, durable queue and explicit runtime dispatch; reply delivery remains open |
| Build a review bot | [Review bot guide](docs/REVIEW-BOT.md) | Review workflow, implementation boundaries and required host integration |

Try “summarize my unread email”, “make an audio briefing”, or “review this PR”.
The [skill directory](skills/README.md) explains which tools or accounts each
workflow needs. Installing instructions does not establish those connections.

## Install a plugin

Clone this repository, then add its local catalog in Codewhale:

```text
/plugin marketplace add codewhale /absolute/path/codewhale-plugin-marketplace/marketplace.json
```

A catalog entry does not install or authorize anything. Install the selected
plugin, review its capabilities, then trust and enable it through Codewhale.

For a development checkout, package a selected local plugin first. Local build
and receipt files can exceed the installer's 5 MiB cap even when the source fits:

```sh
npm run package:plugin -- whalewiki
```

Install the resulting `dist/<name>` directory. Packaging excludes Git-ignored
artifacts, refuses symlinks, enforces the size cap and never overwrites an existing
package. Install only the directory returned by a successful packaging run: an
existing `dist/<name>` can contain older code. Pass `--out /another/output/directory`
for a later build. A clean clone can use the catalog's `path:` sources directly.

Run `npm run check:workflows` for an offline check of the packaged GitHub,
Linear and Notion workflow endpoints, tool filters and sign-in instructions.
See the [connection guide](docs/CONNECTIONS.md) for account setup.

Computer Use is released by its [canonical repository](https://github.com/codewhale-hq/codewhale-cu-plugin).
Its catalog entry pins `computer-use.tar.gz` to the published
[0.17.6 release](https://github.com/codewhale-hq/codewhale-cu-plugin/releases/tag/v0.17.6)
and the publisher's SHA-256. The ordinary plugin Update action checks those same
bytes until a reviewed catalog update changes the pin. Review changed capabilities
before enabling the updated bundle. This plugin launches `node mcp/server.mjs`
from its bundle directory and requires Node 20 or newer on the host's PATH.
The native helper is a separate app on macOS and Windows; Codewhale Desktop
bundles the matching 0.17.6 runtime, and standalone helpers are also available from the
[setup page](https://codewhale.net/computer-use).
Catalog metadata does not establish that a release asset has been published.
This repository does not replace account connection management.

## Develop and verify

Node 22+ and Git are required for repository development. WhaleWiki has no
runtime npm dependencies. Browser tests use Playwright as a dev tool.

```sh
npm ci
npx playwright install chromium
npm run check
npm test && npm run check:web
```

On macOS, browser checks use an installed Google Chrome when available. Set
`CW_BROWSER_PATH` to select another Chromium executable. CI installs Chromium.
Tests never require live service credentials or model calls. Native tests skip
platforms unavailable on the host; those skips are not platform acceptance.

`npm test` runs each plugin's own tests, found by `scripts/test-plugins.mjs`
(`npm run test:plugins`), so a new plugin's tests cannot be left out. Two suites are
opt-in because they need a real Codewhale or the npm registry: `LOOP_E2E=1`
(drives the installed TUI through tmux) and `WAB_E2E=1` (a real React build).

Use `npm run skills -- email` to search the optional workflow, Office, personal, and authoring skills. The Engine installs six starters on a fresh profile. After a reviewed Engine starter change, `npm run sync:skills` refreshes those shared resources and their source pin. Each Cordis skill includes Codewhale-specific host guidance in its installed instructions. The marketplace checks all resource hashes before updating the shared starters. See the [skill directory](skills/README.md).

Computer Use implementation, tests and release packaging live only in its
[canonical repository](https://github.com/codewhale-hq/codewhale-cu-plugin).
The catalog check validates its remote source syntax without fetching or
claiming to verify the released bytes. [Earlier validation evidence](docs/MARKETPLACE-REVIEW-20260919.md)
records the former mirrored layout and its qualification limits.

Core embeds this catalog for offline browsing and installs each selected bundle
through its existing reviewed installer. After a catalog or bundle update,
commit the marketplace change and run `python3 scripts/sync-marketplace.py`
from the sibling Core checkout. Local entries use pinned marketplace archives;
remote entries keep their declared source. A new Computer Use release needs a
reviewed catalog pin update and an Engine snapshot. Core's `Marketplace connection` workflow checks
the pinned catalog on changes and checks current upstream mirrors weekly.
See Core's [marketplace maintenance guide](https://github.com/codewhale-hq/Codewhale/blob/main/docs/PLUGIN_MARKETPLACE.md)
for source ownership, update commands, and the publication order. Catalog
membership never grants trust or enablement to an installed plugin.

## Contribute

Read [CONTRIBUTING.md](CONTRIBUTING.md). Put installable capabilities in `plugins/`,
service setup in `connections/`, and inbound bots in `integrations/`. A plugin
needs a useful capability beyond carrying a service URL. Keep one runtime and
reuse the existing bridge and authentication owners.

Each bundle carries its own license. Vendored integrations retain Core's license
and exact provenance in `integrations/upstream.json`.
