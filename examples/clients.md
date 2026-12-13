# Connecting the desktop app

Run `pnpm build` first. Use an absolute path, quoted as one argument. The Node
process stays on stdio and opens a window only on `reader_start`. If Node is
missing from the client's PATH, use the absolute path to the Node 24 executable.

Use only one configuration per name. Remove the old entry to switch launch
arguments. Start a fresh conversation so the agent has no previous observations.
Keep other browsing and source tools out of the reader task.
After a rebuild, reconnect the MCP server in the client. A fresh chat may
reuse an existing stdio process. Check `reader_commands` with
`{"group":"table","query":"table.summary"}` to confirm that the extended
navigation commands are available.

## Codex

From the repository root in macOS Terminal or Windows PowerShell, run

```sh
codex mcp add a11y -- node "$PWD/dist/apps/mcp/index.js" --demo b --mode test
codex mcp get a11y
```

To unregister the server, run `codex mcp remove a11y`.

## Claude Code

```sh
claude mcp add --transport stdio a11y -- node "$PWD/dist/apps/mcp/index.js" --demo b --mode test
```

To unregister the local entry, run `claude mcp remove a11y` from the same directory.

## OpenCode

Merge the following entry into the project's `opencode.json`. Replace the
example path with the path of your checkout. Forward slashes also work in
Windows paths such as `C:/work/a11y-mcp/dist/apps/mcp/index.js`.

```json
{
  "mcp": {
    "a11y": {
      "type": "local",
      "command": ["node", "/absolute/path/a11y-mcp/dist/apps/mcp/index.js", "--demo", "b", "--mode", "test"],
      "enabled": true
    }
  }
}
```

Set `enabled` to `false` or remove the entry to disconnect.

## Checks

| Environment | Evidence |
| --- | --- |
| macOS 26.7.3 arm64, Node 24.22.3, Electron 45.7.0 / Chromium 156.0.8078.129 | SDK client and server 2.5.0 over stdio, all four demo variants, local origin tests, public GitHub page with external resources |
| GitHub Actions macOS and Windows | [Build, unit tests, Chrome AX and real Electron over stdio](https://github.com/Elur12/a11y-mcp/actions/workflows/ci.yml) |
| Codex CLI 0.177.1 on macOS | Registration, inspection and removal in a temporary configuration with a Cyrillic path |
| Agent through an SDK client on macOS | [One independent demo and handoff](../prompts/validation.md) |
| Codex desktop on macOS | Four separate chats used only the reader MCP on a public travel site. Verified headings, backward navigation, Tab and Shift+Tab, focus transfer, opening a regional page and restarting |
| Codex desktop with the expanded catalog | A new chat used only reader tools to filter and select a level-one heading, spell the first word, find a button and return with Quick Nav, then enter and leave a landmark. Eleven steps, no activation. The main document reported a skipped frame |
| Codex desktop after nested frame support | A fresh chat on [Путешествуем.рф](https://путешествуем.рф/) read the title, found the first heading with Russian Quick Nav, entered the RUSSPASS frame through the rotor and heard a search field and buttons. Returning to spot 0 restored the heading. Fifteen steps, no activation or typing. One button was announced without a name |
| Claude Code 2.1.219 and OpenCode 1.18.32 on macOS | Both CLIs used all five tools on the demo and in read mode on a live site. A [scripted local provider](../tests/clients/README.md) selected the commands |
| Session interruption | [SDK tests](../tests/e2e/lifecycle.test.ts) cover cancellation during a load, a closing window, client disconnect and profile cleanup. Manual cancellation in each chat client and Windows client setup remain unverified |

The desktop chat test used a real agent. The two CLI tests show transport and
tool compatibility only. They do not measure an external model's decisions.
No comparison with native VoiceOver or NVDA has been recorded.
