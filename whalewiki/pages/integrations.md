# Connections and inbound requests

A connection lets a running agent use a service. A bot lets an outside message
request work. Installation and authentication are separate operations.

## Outbound service access

The catalog (`connections/catalog.json`) declares 1,238 remote MCP servers, each
run by the vendor of the service, in 19 categories. 31 are kept by hand: 30
`featured` OAuth and public endpoints that the App builds in, and the host-bearer
`github` entry. The others are not featured: 1,010 came from the official MCP
Registry on 2026-12-27 and carry their `registry` name, and 197 came from the
vendor's own documentation, read the same day apart from the Atomic Mail and two Kling AI
guides, read on 2027-01-01. 10 entries take a key instead of a
sign-in, and their `token` says where to make it and how it is sent.

Each entry's `status` is written from evidence under `connections/qualification/`,
never by hand. An entry that qualified has a full receipt. `checks.json` has one
line per server: what it answered without an account, since when, and the days of
failing checks. Clients list `qualified` entries first and show the rest in a
group labelled as not checked yet. They never list `failed`.

Codewhale uses one hosted client document and one callback for every service. A
service that takes that document, registers nobody and does not promise to name
itself in the sign-in answer is refused, unless `connections/shared-client-review.json`
lists it. Each entry there was looked at by itself and is tied to one address and
one sign-in service. Being in the catalog is not enough.

`npm run qualify -- check` is the unattended check. It reads each server's public
metadata and records how a new client could sign in: with a hosted client ID
metadata document, by dynamic registration, both, or only as an app the vendor
registered. Where no account is needed it also drives the released `codewhale`
client in a throwaway profile through connect, list tools, one read the server
marks read-only, and a second process. It signs in nowhere and registers nothing.
A listed server becomes `failed` on its second bad day in a row, and one good day
clears it. `run --sign-in` is for a person, who signs in and has the runner sign
out again. The catalog checked on 2026-12-28 records 38 entries qualified without
an account and 1,200 awaiting a sign-in or key. Those totals include Atomic Mail and the two Kling AI entries,
checked on 2027-01-01.

New entries come from `scripts/import-connections.mjs`. Its rules accept only a
vendor's own server: a registry name that is a verified domain, a fixed https
address on that domain or on a host the vendor's own pages name, no required
header, no shared hosting. `connections/registry-review.json` records the
judgement calls: the category of each service, and why others were skipped. A
server outside the registry is accepted when a page on the vendor's own site names
its exact address; `connections/vendor-review.json` keeps that page and the day it
was read.
`.github/workflows/check-connections.yml` reruns the check weekly and proposes
the changes, once a maintainer switches it on.

`npm run connections -- list` shows the service recipes and takes a word or a
category to narrow them. `show <name>` prints documented setup commands or a
configuration fragment. `doctor <name>` reports local prerequisites without
contacting the service, changing configuration or claiming authentication. It
never prints token values.

Codewhale handles browser sign-in for reviewed, enabled plugin servers on
builds that support it. `linear-workflow` uses this for triage and handoffs.
`notion-workflow` exposes only page search and fetch. Use the namespaced
server in `codewhale mcp list` for login and logout in the current workspace.
The independent `github-workflow` uses a token from the host environment and
a tool filter for pull requests and issues. Cloudflare and Vercel workflows
rely on CLI setup. A validated plugin package tells you nothing about live
account access or available tool names after sign-in.

For bearer connections like `github`, the generated server entry keeps the
token in the host environment through the native `bearer_token_env_var` field, or
`env_headers` when the key goes in a header of its own.
The directory's `doctor` command only checks whether the variable is present:
it does not contact the service or validate the key. The live qualification
runner checks for redirects before sending a key. Services that require a
custom key header need a separate live check.

## Existing chat adapters

Telegram, WeChat/Weixin, WeCom, Feishu and `bridge-core` are copied from the exact
Core snapshot in `integrations/upstream.json`. Each copied file has a SHA-256
pin. Update the canonical Core implementation first and refresh its complete
changed source/test set here. Their presence does not qualify a live account.

Windows bridge state replacement retries transient sharing violations within a
bounded 2.75-second delay budget. The prior record is preserved if replacement
still fails; the actual Windows file-lock regression checks both release and
permanent-lock outcomes. A write failure is never reported as a durable save.

`npm run integrations -- list` locates each guide. `start <name>` requires a
private absolute env-file path and launches the chosen adapter from its package
directory. Feishu and WeCom have declared dependencies to install first. No plugin
activation automatically starts a bot or listener.

Telegram and Feishu persist the admitted sender's identity for recovery. Before
reattaching after restart they check that identity against the current allowlist
and group policy. Legacy state without identity stays detached. Feishu updates
its reply destination only after admitting the incoming sender.

The current pinned bridges retain the accepted turn's initiating human for
approval decisions. A newer group sender or an unbound legacy button cannot
approve another person's turn. Restart recovery validates that identity before
reattaching. Shared Runtime reads are also bounded (`bridge-core` caps SSE event
frames at 2 MiB and JSON payloads at 8 MiB on success or 4 KiB on error). WeCom
additionally accepts voice, image, video and file messages (downloaded into
`WECOM_MEDIA_DIR` or `<workspace>/media`), steers active turns via `/steer`
instead of dropping concurrent prompts, and rotates reply streams through
`createStreamReply`.

All four pinned bridges now isolate thread ownership per chat in `threadOwners`
outside per-chat state (`ownerLimit` defaults to `actionLimit`, 200 per chat;
Weixin scopes ownership to the paired bot account and chat, while Telegram,
Feishu and WeCom scope by chat). `/threads` sends the chat's recorded owned
IDs to `/v1/threads/summary` (`limit=8`) and filters returned rows by
`ownsThread` (Telegram groups list only the group's current thread if owned).
`/resume`, prompts, `/interrupt`, `/compact` and `decideApproval` reject unowned
threads before calling the Runtime turn or resume endpoints. Loading an
unmigrated `thread-map.json` imports Weixin's legacy `threadBindings` and keeps
each chat's current `threadId` as a pending grant only if a single chat
references it; shared threads are dropped. At startup, `settleLegacyOwners`
checks pending grants against `GET /v1/threads/<id>` (`createdByBridge`:
matching bridge `system_prompt` and configured `workspace`), dropping missing or
foreign-client threads and retrying unreachable Runtime checks every 30 seconds
while keeping recovery paused and answering commands with the fixed unowned-thread
reply.

Weixin also binds durable prompts, accepted operation IDs, saved replies and
uncertain deliveries to the paired bot account; a replacement account cannot
inherit them. Reply context tokens also belong to the paired account, including
pending work that has not yet received a thread ID. New inbound tokens cannot
overwrite another account's retained context; an unbound legacy token cannot
authorize a reply. An explicit `/new` after account replacement durably retains
the old private receipt for human review before binding a fresh conversation; it
never resubmits the old prompt or uncertain reply. Retired receipts are bounded
per chat by the configured action limit (200 by default) and 1 MiB. Reaching
either limit stops replacement before creating a thread; the operator must back
up and reconcile the private records rather than evict uncertain work.
Same-account pending work still blocks replacement. Weixin stays inside a
23.5-hour reply window and default 8-send per-message budget (`WEIXIN_MAX_SENDS_PER_MESSAGE`),
holding overflow behind `继续` / `more` and supporting 6-character approval codes
(`1 <code>` / `2 <code>`). The live poller uses the same tested batch handler
(`handleMessageOnce`): failed handling cannot advance its cursor. QR setup and
reconnect behavior still require real service qualification. These guarantees
come from the same Core owner.

Weixin also queues prompts sent while a turn is active, up to 100 per chat,
and runs them in order. The queue survives a restart; `/stop` interrupts only the
current turn. If the Engine cannot confirm whether the previous prompt started,
queued prompts wait.

## Signed webhook intake

The marketplace-owned webhook bridge reuses `bridge-core`'s runtime client.
Slack requests require a v0 HMAC, a timestamp within five minutes, and configured
team, channel and user admission. Bot messages and message edits are ignored.
Linear requires its raw-body HMAC, a timestamp within one minute, organization
and team admission, and the configured trigger label on issue create/update.

Bodies are capped at 256 KiB. Slack's signed event identity and Linear's signed
body determine duplicate keys. Complete receipts are atomically published in a
private inbox and synced before acknowledgement. HTTP 202 means queued, not
completed. Corrupt receipts and persistence failures cannot masquerade as success.

## Dispatch and recovery

Dispatch is an explicit operator command with an absolute workspace, exact model
and local runtime token. It creates one plan-mode thread and turn per pending
event through `/v1/threads` and `/v1/threads/<id>/turns`, with shell execution,
automatic approvals and trust mode disabled. The runtime owns the actual work.

The dispatcher persists `creating_thread` and `starting_turn` before those
requests. A lost response leaves an uncertain stage or `needs_review`; it is
never blindly retried. A single dispatcher lock also prevents competing workers.
Inspect the receipts and runtime before recovering a stale lock or uncertain
delivery. There is no exactly-once network-delivery claim.

This adapter supplies intake and explicit dispatch. Slack replies, continuing
conversations, approval presentation, result delivery and a supervised worker
remain unfinished. No live Slack/Linear service or model call is claimed here.

## Source basis

- `connections/catalog.json` and `scripts/connections.mjs`: service setup and qualification.
- `scripts/qualify-connections.mjs`, `scripts/connection-preflight.mjs`, `connections/qualification/checks.json` and `tests/qualification.test.mjs`: the runner, the recorded sign-in methods and the status contract.
- `scripts/import-connections.mjs`, `connections/registry-review.json` and `tests/import.test.mjs`: what may be listed, and the decisions made so far.
- `.github/workflows/check-connections.yml`: the weekly check.
- `docs/CONNECTIONS.md`: host authentication boundary and service documentation.
- `integrations/upstream.json` and `integrations/README.md`: source ownership and setup.
- `scripts/integrations.mjs`: package routing and explicit startup.
- `integrations/webhook-bridge/src/lib.mjs`: `parseEvent`, `Inbox`, `dispatch`.
- `integrations/webhook-bridge/src/index.mjs`: bounded HTTP listener and commands.
- `integrations/webhook-bridge/README.md`: durability, recovery and product limits.
