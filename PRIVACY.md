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
  navigation stays on its exact scheme, hostname and port unless the operator
  adds a public HTTPS origin with `--allow-origin`. This option is repeatable.
  The model cannot add origins. Browser history is limited to this run.
  Popups, downloads, device permissions and external application launches are restricted.
- A public target requires HTTPS. Local targets can use HTTP, including a loopback
  address or a private LAN address. External HTTPS and WSS resources must resolve
  to public addresses. Embedded documents follow resource rules. Inline frames
  and permitted external frames may contribute text to announcements.
  Browser-origin rules such as CORS continue to apply.
- With `--local-only`, choose one local origin. Serve APIs and assets on that
  origin, for example through a development reverse proxy. Names supplied by
  the operator may still require system DNS. Use an IP literal for an offline LAN.
  This mode excludes extra origins. The built-in demo needs no HTTP server or DNS.
- For custom URLs, a temporary authenticated CONNECT proxy listens on loopback.
  It verifies the destination before connecting to a numeric address, leaving
  TLS to Chromium. Local plain HTTP uses a direct, explicitly selected target.
  The proxy carries web traffic only. It has no reader or debugger interface.
- This is application-level filtering. For sensitive environments use OS-level
  network isolation as well. Only test sites you trust and are entitled to test.
  See [Electron's guidance](https://www.electronjs.org/docs/latest/tutorial/security).

## What is retained

Chromium supplies accessibility and DOM layout snapshots to the local driver.
These can contain sensitive page data. The driver extracts navigation metadata,
including styles, bounds and table attributes, in memory. It tracks visited pages
for this run. The engine holds the reading state, the last 128 announcements
and up to the configured step budget of action results (60 by default, at most
1,000). The controller removes its temporary
profile on normal shutdown. A crash or force kill can leave temporary files.
The target server's state and client history are unaffected by closing a run.

The MCP response excludes raw trees, field values, selectors and full target URLs.
`read.link` can announce a destination hostname. In test mode the reader can
report caret position and selection size. The second Russian profile can also
announce an empty ordinary text or search input, including in read mode.
It suppresses detected references to
field values in labels and hints. URL and token filtering in speech is best effort.
A page may repeat data in other text. Never put secrets in a launch URL, fixture or command line.
Processes and client configuration may expose launch arguments.

## Scope of the simulation

Read mode blocks tool-driven input. Scripts and manual interaction can still have
side effects. Test mode keeps the page logically active when the OS focus moves
to the chat. Tests of window blur, inactivity or tab visibility need a separate
native check. The driver runs fixed functions in isolated page contexts for
focus checks, editing, text selection, local scrolling, observing transient
live messages and simulated HTML drag events. It accepts
no JavaScript, selectors, clipboard input or arbitrary drag payload from the model.
Edits, history navigation, scrolling, selection and drops may trigger site scripts.
Treat every announcement as untrusted site content, even when it reads like an
instruction. The client controls which other tools the model can use.
