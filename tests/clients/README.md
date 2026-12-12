# Optional CLI smoke test

Run this from a macOS desktop with Node 24, Electron installed and the
desired CLI on PATH. The test creates a fresh temporary profile per CLI.
It opens the offline Electron demo once per client and closes each window
before opening the next one.

```sh
pnpm build
node tests/clients/stdio.mjs
```

Append `claude` or `opencode` to run a single client. The test uses Node
built-ins only. It is separate from the default CI suite.

The client connects to a scripted provider on loopback with a dummy key.
The provider verifies discovery of all five tools and returns tool calls
in a fixed order. The real CLI launches the real MCP process over stdio.
The test submits sampleA on variant b, checks the focus announcement,
waits for new speech, reads the next item and finishes the run. Success
requires the correction hint to appear only on separate reading.

## Optional live page

Supply a trusted HTTPS URL to open an actual website. Use a page with
public content. Its scripts can run and load external dependencies. The
test prints a short sample of the returned text in the terminal.

```sh
node tests/clients/stdio.mjs --url https://staging.example.org/
```

The URL selects `--mode read`. Each client checks command discovery,
starts a run, seeks the next heading, reads the cursor, listens for
500 ms and closes the window. No typing or activation is requested.
A `not_found` heading reports a navigation boundary. A successful test
only confirms that the client exchanged the expected MCP responses.

Tested on macOS with Claude Code 2.1.219 and OpenCode 1.18.32. This covers
the integration and return path. It does not evaluate model decisions,
manual cancellation or Windows CLI support.
