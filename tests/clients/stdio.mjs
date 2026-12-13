import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtemp, rm } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

const model = "claude-sonnet-4-6";
const entry = fileURLToPath(new URL("../../dist/apps/mcp/index.js", import.meta.url));
const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: { url: { type: "string" } },
});
const target = values.url === undefined ? undefined : new URL(values.url);
if (target) {
  assert(
    target.protocol === "https:" && !target.username && !target.password,
    "Use an HTTPS URL without embedded credentials",
  );
}
const launch = target
  ? ["--url", target.href, "--mode", "read"]
  : ["--demo", "b", "--mode", "test"];
const command = [process.execPath, entry, ...launch];

// Each yield produces one model tool request. Its return value came through the CLI.
function* scenario(client) {
  const query = target ? "find.heading.next" : "keyboard.typeFixture";
  const help = yield ["commands", { query }];
  assert(help.commands.some((c) => c.id === query));
  const start = yield ["start", {}];
  assert.equal(start.result, "started");
  assert.equal(start.mode, target ? "read" : "test");
  const { runId } = start;
  let step = 0;
  const act = (command, key) => [
    "step",
    {
      runId,
      expectedStep: step,
      actionId: `action-${step++}`,
      command,
      params: key ? { key } : {},
    },
  ];
  const speech = (data) => data.announcements.map((item) => item.text).join(" ");
  if (target) {
    const heading = yield act("find.heading.next");
    const current = yield act("read.cursor");
    const afterEvent = current.announcements.at(-1)?.event ?? 0;
    const late = yield ["listen", { runId, afterEvent, timeoutMs: 500 }];
    assert.equal((yield ["finish", { runId }]).result, "finished");
    console.log(
      client,
      JSON.stringify({
        start: speech(start),
        heading: heading.result,
        cursor: speech(current),
        listen: late.result,
        limitations: late.limitations,
      }),
    );
    assert(["moved", "not_found"].includes(heading.result));
    assert.equal(current.result, "read");
    assert(speech(current).length > 0);
    if (heading.result === "moved") assert.equal(speech(current), speech(heading));
    assert(["heard", "timeout"].includes(late.result));
    return;
  }
  assert.match(speech(yield act("keyboard.press", "Tab")), /Почтовый индекс/);
  assert.equal((yield act("keyboard.typeFixture", "sampleA")).result, "sent");
  assert.match(speech(yield act("keyboard.press", "Tab")), /Проверить/);
  const activated = yield act("item.activate");
  assert.equal(speech(activated), "Почтовый индекс можно редактировать текст");
  const late = yield [
    "listen",
    { runId, afterEvent: activated.announcements.at(-1).event, timeoutMs: 100 },
  ];
  assert.equal(late.result, "timeout");
  assert.equal(speech(yield act("read.focus")), "Почтовый индекс можно редактировать текст");
  assert.equal(speech(yield act("item.next")), "Введите шесть цифр");
  assert.equal((yield ["finish", { runId }]).result, "finished");
}

// Both CLIs support the Anthropic streaming wire format on a local base URL.
function stream(res, id, action, prefix) {
  function emit(type, payload) {
    res.write(`event: ${type}\ndata: ${JSON.stringify({ type, ...payload })}\n\n`);
  }
  res.writeHead(200, { "content-type": "text/event-stream" });
  emit("message_start", {
    message: {
      id: `msg_${id}`,
      role: "assistant",
      model,
      type: "message",
      content: [],
      usage: { input_tokens: 10, output_tokens: 1 },
    },
  });
  emit("content_block_start", {
    index: 0,
    content_block: action
      ? { type: "tool_use", id: `toolu_${id}`, name: prefix + action[0], input: {} }
      : { type: "text", text: "" },
  });
  emit("content_block_delta", {
    index: 0,
    delta: action
      ? { type: "input_json_delta", partial_json: JSON.stringify(action[1]) }
      : { type: "text_delta", text: "Completed." },
  });
  emit("content_block_stop", { index: 0 });
  emit("message_delta", {
    delta: { stop_reason: action ? "tool_use" : "end_turn", stop_sequence: null },
    usage: { output_tokens: 20 },
  });
  emit("message_stop", {});
  res.end();
}

async function check(client) {
  assert(["claude", "opencode"].includes(client), "Choose claude or opencode");
  const claude = client === "claude";
  const prefix = claude ? "mcp__a11y__reader_" : "a11y_reader_";
  const steps = scenario(client);
  let turn = 0,
    complete = false,
    failure;
  const server = createServer(async (req, res) => {
    try {
      assert(req.method === "POST" && req.url.startsWith("/v1/messages"));
      let body = "";
      for await (const chunk of req) body += chunk;
      const { tools, messages } = JSON.parse(body);
      if (!turn)
        for (const key of ["commands", "start", "step", "listen", "finish"])
          assert(
            tools.some((t) => t.name === prefix + key),
            key,
          );
      const block = messages.at(-1).content[0];
      if (turn) assert.equal(block.tool_use_id, `toolu_${turn}`);
      const next = steps.next(turn ? JSON.parse(block.content) : undefined);
      complete = next.done;
      stream(res, ++turn, next.value, prefix);
    } catch (error) {
      failure ??= error;
      res.writeHead(400).end();
    }
  });
  const cwd = await mkdtemp(join(tmpdir(), "a11y-cli-"));
  try {
    server.listen(0, "127.0.0.1");
    await once(server, "listening");
    const url = `http://127.0.0.1:${server.address().port}`;
    const prompt = target
      ? "Read a heading without page input."
      : "Check the offline delivery form.";
    const args = claude
      ? [
          "--bare",
          "--model",
          model,
          "--strict-mcp-config",
          "--mcp-config",
          JSON.stringify({ mcpServers: { a11y: { command: command[0], args: command.slice(1) } } }),
          "--no-session-persistence",
          "--permission-mode",
          "dontAsk",
          "--tools",
          "",
          "--allowedTools",
          "mcp__a11y",
          "-p",
          prompt,
        ]
      : ["run", "--pure", "--model", `anthropic/${model}`, "--title", "Reader smoke test", prompt];
    const env = {
      PATH: process.env.PATH,
      HOME: cwd,
      TMPDIR: cwd,
      TERM: "dumb",
      LC_ALL: "en_US.UTF-8",
      XDG_CONFIG_HOME: join(cwd, "config"),
      XDG_DATA_HOME: join(cwd, "data"),
      XDG_CACHE_HOME: join(cwd, "cache"),
      XDG_STATE_HOME: join(cwd, "state"),
      NO_PROXY: "127.0.0.1,localhost",
      HTTP_PROXY: "http://127.0.0.1:1",
      HTTPS_PROXY: "http://127.0.0.1:1",
      ANTHROPIC_BASE_URL: url,
      ANTHROPIC_API_KEY: "test-only",
      ENABLE_TOOL_SEARCH: "false",
      CLAUDE_CONFIG_DIR: join(cwd, "claude"),
      CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: "1",
      DISABLE_AUTOUPDATER: "1",
      OPENCODE_DISABLE_AUTOUPDATE: "1",
      OPENCODE_DISABLE_MODELS_FETCH: "1",
      OPENCODE_DISABLE_DEFAULT_PLUGINS: "1",
      OPENCODE_DISABLE_PROJECT_CONFIG: "1",
      OPENCODE_CONFIG_CONTENT: JSON.stringify({
        enabled_providers: ["anthropic"],
        provider: { anthropic: { options: { baseURL: `${url}/v1`, apiKey: "test-only" } } },
        mcp: { a11y: { type: "local", command, enabled: true } },
        permission: { "*": "deny", "a11y_*": "allow" },
      }),
    };
    const cli = spawn(client, args, { env, cwd, stdio: "ignore", timeout: 45000 });
    const [exit] = await once(cli, "close");
    if (failure) throw failure;
    assert.equal(exit, 0, `${client} exited early`);
    assert(complete, `${client} did not finish the scenario`);
    console.log(`${client} passed all five tools in ${target ? "read mode" : "demo b"}`);
  } finally {
    server.close();
    await rm(cwd, { force: true, recursive: true, maxRetries: 3 });
  }
}

for (const name of positionals.length ? positionals : ["claude", "opencode"]) await check(name);
