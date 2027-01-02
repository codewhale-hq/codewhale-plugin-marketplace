# Connections

A **connection** lets a running agent use a service. A **bot integration** lets
an outside message request work from Codewhale. A **plugin** adds reviewed
capabilities, skills or tools. These are different setup tasks.

The six credential-dependent URL wrappers from the initial catalog have been
removed. They added an install/trust step without proving authentication or a
useful tool. Their history remains in Git. The centralized
[connections catalog](../connections/catalog.json) is the single source of truth:
1,238 remote MCP servers, each run by the vendor of the service, in 19 categories
(`dev`, `cloud`, `data`, `productivity`, `payments`, `docs`, `communication`,
`design`, `sales`, `finance`, `commerce`, `research`, `media`, `security`,
`people`, `health`, `education`, `travel` and `other`).

- 31 entries are kept by hand. 30 of them are `featured`, which the App builds in:
  public docs endpoints like `cloudflare-docs`, `deepwiki`, `context7`,
  `aws-knowledge`, `microsoft-learn` and `huggingface`, plus services with a
  sign-in like Stripe, Linear, Cloudflare, Railway, Clerk, Notion, Figma, Sentry,
  Axiom, Expo and Cal.com.
- 197 come from the vendor's own documentation, which names the exact address. The
  page and the day it was read are in
  [vendor-review.json](../connections/vendor-review.json), described
  [below](#add-services-from-a-vendors-documentation).
- 1,010 come from the official MCP Registry and carry their `registry` name. They
  passed the rules and the check described [below](#add-services-from-the-mcp-registry).

Most take a sign-in. 10 entries take a key instead (`"auth": "bearer"`), and
`token` says [where to make it and how it is sent](#services-that-take-a-key).

Five plugins add workflows for services in this catalog. A plugin and the
corresponding connection have separate IDs, reviews and access. Choose one
MCP server per service in a workspace to avoid duplicate tools.

| Plugin | Setup and scope |
| --- | --- |
| [Linear](../plugins/linear-workflow/README.md) | Codewhale browser sign-in for issue handoffs, triage and approved updates. Upgrading from 0.1.0 requires sign-in. |
| [Notion](../plugins/notion-workflow/README.md) | Codewhale browser sign-in for finding pages and preparing cited briefs. Only search and fetch tools are enabled. |
| [GitHub](../plugins/github-workflow/README.md) | Your GitHub token for PR reviews and approved posts. The plugin uses the full endpoint with a tool filter. The separate recipe uses the read-only endpoint. |
| [Cloudflare](../plugins/cloudflare-workflow/README.md) | Preflight and deploy workflows using the CLI and optional connections. |
| [Vercel](../plugins/vercel-workflow/README.md) | Deploy, environment and log workflows using the Vercel CLI. |

For Linear and Notion use a Codewhale build that supports sign-in for reviewed
plugin MCP servers. After review and enablement, look up the namespaced server
with `codewhale mcp list` in the same workspace. Follow the plugin's login and
logout instructions. Check the account and requested access in the browser.
The plugin tool filter may expose fewer actions than the provider grant.

## Find the correct setup

```sh
npm run connections -- list
npm run connections -- list payments
npm run connections -- show linear
npm run connections -- doctor github
```

`show` prints the host's setup commands or a config fragment. It does not replace
an existing config or copy tokens. `doctor` reports local prerequisites; it never
claims a token is authenticated or a tool works. It does not make network calls.

[connections/catalog.json](../connections/catalog.json) contains the endpoint,
auth method, qualification status and primary documentation. The status is
written by the qualification runner from its evidence, never by hand:

| Status | Meaning |
| --- | --- |
| `qualified` | The released Codewhale client connected to the real endpoint, listed tools, made one read, did it again in a new process and, where there is a sign-in, lost access after sign-out |
| `needs-sign-in` | The server answers and offers a sign-in that a client like Codewhale can use, or turns away a caller without the key it takes; nobody has run it with an account yet |
| `needs-read` | It connects and lists tools without an account, but there is no read to try |
| `failed` | Two unattended checks in a row went wrong, or a person's own run did; the evidence says how |
| `documented` | A sign-in-free route that has not been run |

Clients list `qualified` entries first and show the rest in a group labelled as
not checked yet. They never list `failed`. Any other server stays reachable by
adding its URL by hand. Use the official docs linked in the entry before
granting access.

`needs-sign-in` is not a promise that the sign-in completes. A vendor can still
turn an unknown client away on its consent page, ask for a paid plan or need an
admin's approval. Only a signed-in run shows that.

## Qualify a connection

```sh
npm run qualify -- check
npm run qualify -- run --sign-in --only linear
npm run qualify -- apply
npm run qualify -- report
npm run qualify -- preflight --only linear
```

`check` is the unattended check. It reads each server's public MCP and OAuth
metadata and records whether it works without an account and, if not, how a new
client can sign in: with a hosted client ID metadata document (`document`), by
dynamic registration (`registration`), `both`, or only as an app the vendor
registered ahead of time (`registered-apps`). It holds the metadata to the rules
a careful client applies: it must cover this address, come from the issuer it
names and offer PKCE with S256. For entries listed without a sign-in it then
drives the `codewhale` on your `PATH` in a throwaway profile with usage
reporting off. It sends no credential, registers nothing, calls only tools the
server marks read-only, and sends a host one request at a time.

An entry that takes a key is checked only that far: the server answers, and it
turns away a caller without one with 401 or 403.

`run` is for a person. With `--sign-in` it opens each vendor's consent page in
turn; sign in with an account you are happy to test with, and the runner signs
out again before it moves on. For an entry that takes a key, set the variable it
asks for, such as `RENDER_API_KEY`, in the shell first. The runner first asks the
address without the key and stops if it redirects, passes the variable's name
rather than the key to the client, and removes the key from anything it prints or
keeps. It cannot run an entry whose key goes in a header of its own. `apply` writes the statuses into the catalog,
`report` prints the evidence, and `preflight` prints everything one server says
about itself without writing anything.

The evidence is in `connections/qualification/`:

- `<id>.json` is the full receipt of an entry that qualified. It records `kind`:
  a run against a local test server is a `fixture` and never changes a vendor
  entry's status.
- `checks.json` has one line per server: what it answered, since when, and the
  days of any failing checks. A server fails on the second bad day in a row, and
  one good day clears it. A server that turns automated reads away keeps its last
  real finding. `left_out` lists the candidates that were checked and not listed,
  with the reason.

An entry can name its read under `qualify.read`: a tool, its arguments and,
optionally, text the result must contain. Pick a read that changes nothing. If an
entry names none, the runner tries tools the server marks read-only that need no
arguments and keeps the first that works.

[check-connections.yml](../.github/workflows/check-connections.yml) runs the
check every Monday and opens a pull request with what changed. It needs no
secret. It stays off until a maintainer sets the repository variable
`CHECK_CONNECTIONS` to `on`.

## Add services from the MCP Registry

```sh
npm run connections:import -- fetch
npm run connections:import -- review --names names.json
npm run connections:import -- select
npm run qualify -- check --catalog connections/candidates/catalog.json --out connections/candidates
npm run connections:import -- add
```

`fetch` saves the [official registry](https://registry.modelcontextprotocol.io).
`review` lists the names nobody has decided on yet that pass the rules. Decide on
each in [registry-review.json](../connections/registry-review.json): under `list`
with a category, or under `skip` with the reason. `select` turns the `list` names
into candidates, the runner checks them, and `add` puts the ones that passed into
the catalog. Every step can be run again. To take a service out, move its name to
`skip` and run `add`.

A server is accepted only if all of this holds:

- The latest registry version is active, and it is remote over streamable HTTP at
  one fixed https address, with no required header and no variable in the address.
- It is the vendor's own. The registry name is a domain, which the registry
  verified, not a GitHub name. The server runs on that domain, or on a host that a
  page on that domain names (`page` in the review). Shared hosting, MCP hosting
  platforms, tests and demos are refused.
- The vendor has a working page to link to.
- It answers, and a new client can sign in. A server that works without an account
  is listed that way only when someone looked and set `open`: one harmless read
  does not show that the rest is useful.
- The released client can work with it, and no tool asks for a password or key.

There is one entry per service, for the vendor's main server. Names and summaries
come from the registry entry; the review supplies one where the registry has none
or does not say what the service does. When unsure, leave it out.

## Add services from a vendor's documentation

Many vendors publish their server only in their own documentation. Read the page,
then add the service to
[vendor-review.json](../connections/vendor-review.json): under `list` with `name`,
`url`, `category`, `summary`, `docs` (the page) and `read_on` (the day you read
it), or under `skip` with the reason. Then:

```sh
npm run connections:import -- vendors
npm run qualify -- check --catalog connections/candidates/catalog.json --out connections/candidates
npm run connections:import -- add
```

`vendors` reads each page again and accepts a server only if the page is on the
vendor's own site and names that exact address. If only a browser can show the
page, `seen` says so. The check and the rules for listing are the same as for the
registry. `kept` names the entries that were here before either review.

Leave out a vendor that signs in only apps it approved, even when its metadata
offers registration to anyone: its documentation is the better witness. If it
also takes a key, add `token` and say why under `key_only`. A server whose address
differs for each customer, or that needs a header which is not a secret, cannot be
listed yet.

## Services that take a key

```json
"auth": "bearer",
"token": {
  "url": "https://example.com/settings/api-keys",
  "headers": [{ "name": "X-Api-Key" }]
}
```

- `url` is the vendor's page where a person makes the key, or the page that says
  how when there is no direct link.
- `headers` is left out for the usual `Authorization: Bearer`. Otherwise it has one
  to four items: `name`, an optional `scheme` (the word before the key) and a
  `label` of at most 40 characters when there is more than one key to tell apart.

Each header holds a secret. Names that carry the request itself, or belong to a
proxy or the MCP transport, are refused:
[connection-token.mjs](../scripts/connection-token.mjs) has the list, which is the
one the Platform applies. No key is ever stored in this repository.

## Services that may use the shared client without naming themselves

Codewhale introduces itself to every service with the same hosted client document
and the same callback. A service that promises to name itself in the sign-in
answer (RFC 9207) lets the client notice when one service passes off another's
answer. Some take the document, register nobody and do not make that promise. For
those, a hostile service could send a person on to another one and collect the
answer.

Being in the catalog is not enough to rule that out, because most entries come
from a registry anyone can publish to. So clients allow such a sign-in only for the
services listed in
[shared-client-review.json](../connections/shared-client-review.json), each looked
at by itself, and only while the server names the same sign-in service (`issuer`).
Every other one is refused with the reason.

```sh
npm run connections:shared-client
npm run connections:shared-client -- scan
```

`scan` reads public metadata and says which services need a decision. Put one under
`list` only when all of this holds; otherwise put it under `skip` with the reason:

- The vendor controls the domain the server runs on.
- A page of the vendor's, other than the server's own, names this exact address
  (`docs`). If the page is on another domain, `docs_elsewhere` says how the two
  belong together.
- The sign-in service is on the vendor's domain, and `sign_in_run_by` says who runs
  it.

The first command, which `npm run check` also runs, fails on an unknown service, a
missing reason, or an address that differs from the catalog. When a service changes
its address or its sign-in service, look at it again.

## Sign in from the terminal

For a supported OAuth service, the ordinary terminal flow is:

```sh
codewhale mcp add linear --url https://mcp.linear.app/mcp
codewhale mcp login linear
codewhale doctor
```

The real qualification is: authorize the intended account, list tools, perform
one permitted read, verify its result, restart and verify reconnect, then revoke
and verify loss of access. Account authorization should be reused across sessions
through Codewhale's existing connection owner, with grants controlling which
agent can use it. A plugin installation is not that account connection.

## Check email delivery with Atomic Mail

[Atomic Mail](https://docs.atomicmail.ai/mcp-remote) gives an agent a dedicated
inbox. For example, after Resend reports a welcome email as sent, you can
check what actually arrived at the test address.

Run `npm run connections -- show atomicmail` for the setup commands. Sign in
through the browser with a dedicated test account and grant read-only access.
The grant covers all inboxes on that account. Trigger a signup in staging,
then ask Codewhale:

> Search the test inbox for welcome emails from our staging app in the last
> ten minutes. Did exactly one arrive? Report the subject and time without
> opening links or replying.

## What the initial bundles got wrong

- **Resend:** its official remote setup uses browser OAuth. `RESEND_API_KEY` in a
  bearer environment variable was not a verified remote login. The local server
  has separate setup. [Resend's official server](https://github.com/resend/resend-mcp)
- **Vercel:** its remote server uses OAuth and used to accept approved clients
  only. Vercel's docs now let a client connect without review when it identifies
  itself with a hosted client ID metadata document, so `vercel` is a connection.
  A `VERCEL_TOKEN` wrapper does not establish compatibility.
  [Vercel MCP](https://vercel.com/docs/agent-resources/vercel-mcp)
- **Slack:** its MCP path requires an eligible app and confidential OAuth client
  credentials. Adding only a URL or client ID does not complete that setup.
  [Slack MCP authentication](https://docs.slack.dev/ai/slack-mcp-server/)
- **Linear:** the official endpoint supports OAuth and direct API-key bearer
  authentication. The new guidance starts with its read-only endpoint.
  [Linear MCP](https://linear.app/docs/mcp)

Plugin-contributed MCP servers currently cannot invoke Codewhale's interactive
OAuth login path. User-level MCP configuration can. Keep authentication in the
host; do not work around this with browser-driving login scripts, copied OAuth
tokens or an extra credential store inside every plugin.

## Bots and webhooks

See [integrations/README.md](../integrations/README.md). Existing chat bridges
use `codewhale serve --http` and `/v1/threads` + `/v1/threads/<id>/turns`.
The previous `/v1/apps/sessions` recipe did not describe the existing bridge
contract and has been retired.

Slack Events and Linear webhooks also require request authentication, replay
protection, admission rules, durable storage and recovery. The supplied webhook
bridge implements intake and explicit dispatch. A complete Slackbot also needs
reply delivery, session continuity, approval presentation and installed service
verification; it is not described as a finished bot here.
