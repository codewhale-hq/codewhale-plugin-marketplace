# Connections

A **connection** lets a running agent use a service. A **bot integration** lets
an outside message request work from Codewhale. A **plugin** adds reviewed
capabilities, skills or tools. These are different setup tasks.

The six credential-dependent URL wrappers from the initial catalog have been
removed. They added an install/trust step without proving authentication or a
useful tool. Their history remains in Git. The centralized
[connections catalog](../connections/catalog.json) is the single source of truth
for 32 trusted official remote MCP endpoints grouped across six categories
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
auth method, qualification status and primary documentation. `documented` means
the service documents the route; it does **not** mean this checkout completed
its login. Use the official docs linked there before granting access.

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
through the browser, select the test inbox and grant read access. Trigger a
signup in staging, then ask Codewhale:

> Search the test inbox for welcome emails from our staging app in the last
> ten minutes. Did exactly one arrive? Report the subject and time without
> opening links or replying.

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
