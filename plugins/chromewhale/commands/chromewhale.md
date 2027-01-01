---
description: Check the Codewhale for Chrome bridge, explain manual pairing or set up the extension
usage: /chromewhale [status|token|setup|setup --remove]
---

$ARGUMENTS

- **No arguments, or `status`** — Call this plugin's `bridge_status` tool
  with no arguments. Report the port, whether the bridge is up and whether
  the side panel is paired. A null pairing state means unknown. If the
  bridge is up with no panel attached, ask the user to open the side panel
  from the toolbar. If the tool is unavailable, check that the plugin is
  enabled. Shell networking can be unavailable even when the bridge works.

- **`token`** — Explain manual pairing only. Never request, read, run a
  command to retrieve, or display the pairing token. Direct the user to the
  Manual pairing section of the installed README. They must use their own
  interactive terminal outside the agent and enter the result directly in
  the panel's Settings. Keep the token out of chat.

For setup or removal, locate the installed root with `/plugin show chromewhale`
and run the requested command from that directory.

- **`setup`**: first-time setup. Say up front, in these words or close to
  them: Codewhale for Chrome is a **developer preview** — it is **loaded unpacked**, not
  from the Chrome Web Store, and it **uses your own Chrome profile**, with your
  logged-in sessions. Then run:

  ```sh
  node bin/chromewhale.mjs setup
  ```

  It copies the extension to a stable path (`~/.codewhale/chromewhale/extension`
  unless `CHROMEWHALE_STATE_DIR` or `CODEWHALE_HOME` say otherwise) and installs
  the connector — a per-user Native Messaging host that pairs the side panel
  with this session automatically, so there is nothing to paste. It prints the
  path, which browsers got the connector, and numbered steps. Give the user the
  path and the steps exactly as printed; never point them at the plugin's
  staged root. After a plugin update, run `setup` again and have them click
  **Reload** on the Codewhale for Chrome card in `chrome://extensions`.

  If no browser profile was found, explain the manual steps above and
  check the result with `bridge_status`.

- **`setup --remove`**: unregister the connector from every browser:

  ```sh
  node bin/chromewhale.mjs setup --remove
  ```

Explain the permission model once, plainly, when setting up: Codewhale for Chrome can
touch only sites the user allows in the panel; the default answer is **Allow
for this session**, which Chrome forgets when it exits, and **Always allow** is
a separate click. Allowing a site grants Chrome's own host permission for that
origin. Submitting a form always asks for a confirming click, even on an
allowed site. The panel's Pause button stops every browser tool at once. It
never types into password, one-time-code, or payment-card fields.
