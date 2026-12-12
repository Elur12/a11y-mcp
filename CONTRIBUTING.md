# Contributing to a11y-mcp

## Run the checks

Use Node.js 24 or later, pnpm 11.25.0 and Google Chrome on macOS or Windows.
Run these commands from the repository root in a desktop session.

```sh
pnpm install --frozen-lockfile
pnpm exec install-electron
pnpm typecheck
pnpm lint
pnpm test
pnpm test:e2e
```

The end-to-end suite builds the project, checks the fixture in Chrome and
opens Electron windows through MCP. Let the tests control keyboard focus.
No model or API key is required.

## Propose a change

- Describe the task, the command sequence and the observation that changes.
  Include the checks you ran and your OS.
- For a new command, add a [catalog entry](packages/commands/index.ts) with a
  source link, a usage example in the PR and a test for a boundary case.
  Keep the status `simulated` until a native comparison is documented.
- For a difference with VoiceOver, use the
  [comparison template](.github/ISSUE_TEMPLATE/divergence.md). A small HTML
  example with synthetic data is enough. Keep browser observations, simulated
  speech and native speech separate.
- For a possible vulnerability, follow the [private reporting process](SECURITY.md).
