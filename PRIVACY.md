# Data flow and limits

A local Node process accepts MCP requests over standard input and output.
Opening a run starts a separate Electron process with a fresh temporary profile
and a non-persistent browsing session. The renderer gets no preload or Node access.
Browser control uses a private parent/child channel and the in-process debugger.
There is no remote debugging service, hosted backend, project telemetry or model key.

## What leaves your computer

- The target receives ordinary browser traffic, including your IP and any
  synthetic input the page sends. By default, public HTTPS and WSS dependencies
  can receive requests too. A third-party script runs with the page's privileges.
- Your MCP client receives command results and simulated speech. It may keep them
  in chat history or forward them to your model provider. The local-only flag
  does not control that client. Check its settings before using private content.
- You decide what to share with a developer. Review every excerpt first.

## Network policy

- The operator fixes an HTTP(S) URL before the model connects. Main-frame
  navigation stays on its exact scheme, hostname and port. Subframes, popups,
  downloads, device permissions and external application launches are restricted.
- A public target requires HTTPS. Local targets can use HTTP, including a loopback
  address or a private LAN address. External HTTPS and WSS resources must resolve
  to public addresses. Browser-origin rules such as CORS continue to apply.
- With `--local-only`, choose one local origin. Serve APIs and assets on that
  origin, for example through a development reverse proxy. Names supplied by
  the operator may still require system DNS. Use an IP literal for an offline LAN.
  The built-in demo needs no HTTP server or DNS for its content.
- For custom URLs, a temporary authenticated CONNECT proxy listens on loopback.
  It verifies the destination before connecting to a numeric address, leaving
  TLS to Chromium. Local plain HTTP uses a direct, explicitly selected target.
  The proxy carries web traffic only. It has no reader or debugger interface.
- This is application-level filtering. For sensitive environments use OS-level
  network isolation as well. Only test sites you trust and are entitled to test.
  See [Electron's guidance](https://www.electronjs.org/docs/latest/tutorial/security).

## What is retained

The engine holds the current accessibility snapshot, the last 128 announcements
and up to 60 action results in process memory. The controller removes its temporary
profile on normal shutdown. A crash or force kill can leave temporary files.
The target server's state and client history are unaffected by closing a run.

The MCP response excludes raw trees, field values, selectors and target URLs.
URL and token filtering in speech is best effort. A page may repeat data in
other text. Never put secrets in a launch URL, fixture or command line.
Processes and client configuration may expose launch arguments.

## Scope of the simulation

Read mode blocks tool-driven input. Scripts and manual interaction can still have
side effects. Test mode keeps the page logically active when the OS focus moves
to the chat. Tests of window blur, inactivity or tab visibility need a separate
native check. The tool does not evaluate arbitrary JavaScript from the agent.
Treat every announcement as untrusted site content, even when it reads like an
instruction. The client controls which other tools the model can use.
