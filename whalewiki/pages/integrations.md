# Connections and inbound requests

A connection lets a running agent use a service. A bot lets an outside message
request work. Installation and authentication are separate operations.

## Outbound service access

The catalog currently declares 31 trusted official remote MCP connection
recipes (`connections/catalog.json`) grouped across six categories (`dev`,
`cloud`, `data`, `productivity`, `payments`, `docs`), including 30 featured
OAuth and public endpoints eligible for Desktop sync (`Stripe`, `Linear`,
`Cloudflare`, `Cloudflare Docs`, `Railway`, `Clerk`, `Notion`, `Figma`,
`Sentry`, `Axiom`, `Supabase`, `Atlassian Rovo`, `Expo`, `Cal.com`,
`Hugging Face`, etc.) plus the host-bearer `github` entry. Each Desktop build pins a catalog revision.
The counts describe available recipes. Authentication and live service checks
are separate steps.

Each entry's `status` is written from a receipt under
`connections/qualification/`. `npm run qualify -- run` drives the released
`codewhale` client in a throwaway profile through connect, list tools, one
read, a second process and, where there is a sign-in, sign-out. On
2026-12-27 the eight sign-in-free entries qualified this way on Codewhale
0.10.6; the other 23 are `needs-sign-in` until someone runs them with
`--sign-in`. `npm run qualify -- preflight` records which sign-in each endpoint
accepts from its public metadata: 14 take a client ID metadata document, 7
more take dynamic registration, and GitHub needs a client registered ahead of
time. It also asks each endpoint for `server/discover`: seven of the nine that
answer without sign-in already list MCP revision 2026-07-28.

`npm run connections -- list` shows the service recipes. `show <name>` prints
documented setup commands or a configuration fragment. `doctor <name>` reports
local prerequisites without contacting the service, changing configuration or
claiming authentication. It never prints token values.

OAuth belongs to the host connection owner. Plugin-contributed MCP servers
cannot use the current interactive OAuth login path. The catalog therefore
keeps service setup outside installable URL wrappers.

`cloudflare-workflow`, `github-workflow`, `linear-workflow` and `vercel-workflow`
are installable plugins that sit beside those recipes under different ids. They add reviewed
skills and commands. `github-workflow` and `linear-workflow` declare the service's remote MCP with a
bearer token read from an environment variable, because plugin MCP cannot run
OAuth; `cloudflare-workflow` and `vercel-workflow` ship no MCP and use CLI workflows. Both MCP
endpoints answered 401 without a token when checked, and no authenticated call
has been made, so tool names in those skills are unverified against a live
account.

For bearer connections like `github`, the generated server entry keeps the
token in the host environment through the native `bearer_token_env_var` field.
The directory's `doctor` command only checks whether the variable is present:
it does not contact the service or validate the key.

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
- `scripts/qualify-connections.mjs`, `connections/qualification/preflight.json` and `tests/qualification.test.mjs`: the runner, the recorded sign-in methods and the status contract.
- `docs/CONNECTIONS.md`: host authentication boundary and service documentation.
- `integrations/upstream.json` and `integrations/README.md`: source ownership and setup.
- `scripts/integrations.mjs`: package routing and explicit startup.
- `integrations/webhook-bridge/src/lib.mjs`: `parseEvent`, `Inbox`, `dispatch`.
- `integrations/webhook-bridge/src/index.mjs`: bounded HTTP listener and commands.
- `integrations/webhook-bridge/README.md`: durability, recovery and product limits.
