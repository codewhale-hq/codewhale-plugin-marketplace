# Connections

A **connection** lets a running agent use a service. A **bot integration** lets
an outside message request work from Codewhale. A **plugin** adds reviewed
capabilities, skills or tools. These are different setup tasks.

The six credential-dependent URL wrappers from the initial catalog have been
removed. They added an install/trust step without proving authentication or a
useful tool. Their history remains in Git. The centralized
[connections catalog](../connections/catalog.json) is the single source of truth
for 31 trusted official remote MCP endpoints grouped across six categories
(`dev`, `cloud`, `data`, `productivity`, `payments`, `docs`), including public
docs endpoints like `cloudflare-docs`, `deepwiki`, `context7`, `aws-knowledge`,
`microsoft-learn` and `huggingface`, plus OAuth services like Stripe, Linear,
Cloudflare, Railway, Clerk, Notion, Figma, Sentry, Axiom, Expo and Cal.com.

Four installable plugins sit on top of services that also have a connection
recipe: `cloudflare-workflow`, `github-workflow`, `linear-workflow` and
`vercel-workflow`. They are named differently from the recipe ids (`cloudflare`,
`github`, `linear`, `vercel`) on purpose, so a recipe and a plugin never share an id. What they add is real work, not a URL: pull
request review and issue triage, issue claim and status updates, and deploy,
environment and log workflows, each with a rule that shared writes need your
approval. `github-workflow` and `linear-workflow` do carry a remote MCP endpoint
and read a token you provide from an environment variable, because plugin MCP
cannot run the interactive login yet. If you want browser OAuth instead, add the
server at user level with the commands below and do not enable the plugin's
copy. `vercel-workflow` ships no MCP server; it uses your Vercel CLI login.
Neither the recipe nor the plugin proves the other works.

## Find the correct setup

```sh
npm run connections -- list
npm run connections -- show linear
npm run connections -- doctor github
```

`show` prints the host's setup commands or a config fragment. It does not replace
an existing config or copy tokens. `doctor` reports local prerequisites; it never
claims a token is authenticated or a tool works. It does not make network calls.

[connections/catalog.json](../connections/catalog.json) contains the endpoint,
auth method, qualification status and primary documentation. The status is
written by the qualification runner from a receipt, never by hand:

| Status | Meaning |
| --- | --- |
| `qualified` | The released Codewhale client connected to the real endpoint, listed tools, made one read, did it again in a new process and, where there is a sign-in, lost access after sign-out |
| `needs-sign-in` | The route is documented and answers; nobody has signed in to run it yet |
| `needs-read` | It connects and lists tools, but the entry names no read to try |
| `failed` | A step failed; the receipt says which |
| `documented` | A sign-in-free route that has not been run |

Clients list `qualified` entries. Anything else stays reachable by adding its
URL by hand. Use the official docs linked in the entry before granting access.

## Qualify a connection

```sh
npm run qualify -- preflight
npm run qualify -- run
npm run qualify -- run --sign-in --only linear
npm run qualify -- apply
```

`preflight` reads each endpoint's public MCP and OAuth metadata and records
which sign-in it accepts: a client ID metadata document, dynamic registration,
or a client registered ahead of time. It sends no credential and registers
nothing. `run` drives the `codewhale` on your `PATH` in a throwaway profile
with usage reporting off, and writes one receipt per entry under
`connections/qualification/`. Without `--sign-in` it runs only the entries that
need none. With `--sign-in` it opens each vendor's consent page in turn; sign in
with an account you are happy to test with, and the runner signs out again
before it moves on. `apply` writes the statuses into the catalog.

Each entry names its read under `qualify.read`: a tool, its arguments and,
optionally, text the result must contain. Pick a read that changes nothing.
A receipt records `kind`. A run against a local test server is a `fixture`
and never changes a vendor entry's status.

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

## What the initial bundles got wrong

- **Resend:** its official remote setup uses browser OAuth. `RESEND_API_KEY` in a
  bearer environment variable was not a verified remote login. The local server
  has separate setup. [Resend's official server](https://github.com/resend/resend-mcp)
- **Vercel:** its remote server uses OAuth and requires an approved client.
  Codewhale was absent from the documented supported-client list when checked
  September 11, 2026. A `VERCEL_TOKEN` wrapper does not establish compatibility.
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
