import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { mkdtempSync, rmSync, statSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { resolve } from "node:path";
import type { JsonSchemaType } from "@modelcontextprotocol/sdk/validation";
import { AjvJsonSchemaValidator } from "@modelcontextprotocol/sdk/validation/ajv";
import { test, expect } from "vitest";
import { encrypt } from "../vendor/encryption";
import { examples, extendedExamples, writeExamples } from "./examples";

type NativeTool = {
  name: string;
  description: string;
  parameters: JsonSchemaType;
};

function checkCatalog(
  tools: NativeTool[],
  prefix: string,
  expected: Record<string, object>,
) {
  expect(tools.map((t) => t.name).sort()).toEqual(
    Object.keys(expected)
      .map((name) => prefix + name)
      .sort(),
  );
  const validator = new AjvJsonSchemaValidator();
  for (const { name, description, parameters } of tools) {
    expect(description, name).toMatch(/\S/);
    expect(parameters, name).toMatchObject({
      type: "object",
      properties: expect.any(Object),
      additionalProperties: false,
    });
    const example = expected[name.slice(prefix.length)];
    const validate = validator.getValidator(parameters);
    const result = validate(example);
    expect(result.valid, `${name}: ${result.errorMessage}`).toBe(true);
    expect(validate({ ...example, unexpected: true }).valid, name).toBe(false);
    if ("expectedSeq" in example) {
      expect(parameters.required, name).toContain("expectedSeq");
      expect(validate({ ...example, expectedSeq: 0 }).valid, name).toBe(false);
    }
    for (const key of parameters.required ?? []) {
      const missing: Record<string, unknown> = { ...example };
      delete missing[key];
      expect(validate(missing).valid, `${name}.${key}`).toBe(false);
    }
  }
}

// On timeout, stop the test's Linux process group, never a shared service.
async function run(
  bin: string,
  argv: string[],
  env: NodeJS.ProcessEnv,
  signal: AbortSignal,
) {
  signal.throwIfAborted();
  const child = spawn(bin, argv, {
    cwd: env.HOME,
    env,
    detached: true,
    stdio: ["ignore", bin === "opencode" ? "ignore" : "pipe", "ignore"],
  });
  let out = "";
  child.stdout?.setEncoding("utf8").on("data", (chunk) => (out += chunk));
  const deadline = AbortSignal.any([signal, AbortSignal.timeout(30000)]);
  const stop = () => {
    if (!child.pid) return;
    try {
      process.kill(-child.pid, "SIGKILL");
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ESRCH") throw error;
    }
  };
  deadline.addEventListener("abort", stop, { once: true });
  try {
    const [code] = await once(child, "close");
    deadline.throwIfAborted();
    if (code !== 0) throw Error(`CLIENT_EXIT ${bin}: ${code}`);
    if (out.includes(env.LAB_TOKEN!) || out.includes(env.LAB_PASSWORD!))
      throw Error("CLIENT_CREDENTIAL_LEAK");
    return out;
  } finally {
    deadline.removeEventListener("abort", stop);
  }
}

function parseReply(text: string) {
  try {
    return JSON.parse(text);
  } catch {
    throw Error("INVALID_CLIENT_JSON");
  }
}

// A deterministic local chat completion requests exactly one native OpenCode tool.
async function openCodeCall(
  env: NodeJS.ProcessEnv,
  server: object,
  name: string,
  input: object,
  signal: AbortSignal,
) {
  const key = randomUUID();
  let catalog: NativeTool[] | undefined;
  let result: string | undefined;
  const model = createServer(async (req, res) => {
    if (
      req.method !== "POST" ||
      req.url !== "/v1/chat/completions" ||
      req.headers.authorization !== `Bearer ${key}`
    ) {
      res.writeHead(404).end();
      return;
    }
    let offered: NativeTool[];
    try {
      let body = "";
      for await (const chunk of req.setEncoding("utf8")) body += chunk;
      if (body.includes(env.LAB_TOKEN!) || body.includes(env.LAB_PASSWORD!)) {
        res.writeHead(403).end();
        return;
      }
      const { messages, tools } = parseReply(body);
      const tool = messages.find(
        (m: { role: string; tool_call_id: string }) =>
          m.role === "tool" && m.tool_call_id === "call_1",
      );
      if (tool) result = tool.content;
      offered = (tools ?? [])
        .map((t: { function: NativeTool }) => t.function)
        .filter((t: NativeTool) => t?.name.startsWith("sp_"));
    } catch {
      res.writeHead(400).end();
      return;
    }
    const call = !catalog && offered.some((t) => t.name === `sp_${name}`);
    if (call) catalog = offered;
    const delta = call
      ? {
          role: "assistant",
          tool_calls: [
            {
              index: 0,
              id: "call_1",
              type: "function",
              function: {
                name: `sp_${name}`,
                arguments: JSON.stringify(input),
              },
            },
          ],
        }
      : { role: "assistant", content: "done" };
    res.writeHead(200, { "Content-Type": "text/event-stream" });
    for (const [d, finish_reason] of [
      [delta, null],
      [{}, call ? "tool_calls" : "stop"],
    ])
      res.write(
        `data: ${JSON.stringify({ id: "lab", object: "chat.completion.chunk", created: 1, model: "lab", choices: [{ index: 0, delta: d, finish_reason }] })}\n\n`,
      );
    res.end("data: [DONE]\n\n");
  });
  model.listen(0, "127.0.0.1");
  try {
    await once(model, "listening");
    const address = model.address();
    if (!address || typeof address === "string") throw Error("ADDRESS");
    const providers = {
      lab: {
        package: "@ai-sdk/openai-compatible",
        settings: {
          baseURL: `http://127.0.0.1:${address.port}/v1`,
          apiKey: "{env:LAB_CHAT_KEY}",
        },
        models: { lab: { name: "Lab" } },
      },
    };
    writeFileSync(
      `${env.HOME}/opencode.json`,
      JSON.stringify({ providers, mcp: { servers: { sp: server } } }),
      { mode: 0o600 },
    );
    await run(
      "opencode",
      ["--standalone", "run", "--auto", "-m", "lab/lab", "test"],
      { ...env, LAB_CHAT_KEY: key },
      signal,
    );
    if (!catalog || !result) throw Error("NO_RESULT_" + name);
    const parsed = parseReply(result);
    return {
      catalog,
      reply:
        parsed.error?.type === "tool.execution"
          ? parseReply(parsed.error.message)
          : parsed,
    };
  } finally {
    const closed = once(model, "close");
    model.close();
    model.closeAllConnections();
    await closed;
  }
}

const url = "http://127.0.0.1:19876";
async function post(path: string, body: unknown, token?: string) {
  const r = await fetch(`${url}/api/${path}`, {
    method: "POST",
    redirect: "error",
    signal: AbortSignal.timeout(15000),
    body: JSON.stringify(body),
    headers: {
      "Content-Type": "application/json",
      ...(token && { Authorization: `Bearer ${token}` }),
    },
  });
  if (!r.ok) throw Error(`${path}: ${r.status}`);
  return parseReply(await r.text());
}

test.runIf(process.env.RUN_SP_CLIENTS === "1").for([
  ["opencode", false],
  ["hermes", false],
  ["opencode", true],
  ["hermes", true],
] as const)(
  "%s stdio writable=%s",
  { timeout: 180000 },
  async ([client, writable], { signal }) => {
    const home = mkdtempSync(resolve(tmpdir(), "sp-client-"));
    try {
      expect(statSync(home).mode & 0o777).toBe(0o700);
      const { token } = await post("test/create-user", {
        email: `${randomUUID()}@example.org`,
        password: randomUUID(),
      });
      if (typeof token !== "string" || !token.trim()) throw Error("LAB_TOKEN");
      const password = randomUUID();
      const title = randomUUID();
      const state = {
        note: { ids: [], entities: {}, todayOrder: [] },
        tag: { ids: [], entities: {} },
        task: {
          ids: ["t"],
          entities: { t: { id: "t", title, projectId: "p", tagIds: [] } },
        },
        project: {
          ids: ["p"],
          entities: {
            p: {
              id: "p",
              title: "Project",
              taskIds: ["t"],
              backlogTaskIds: [],
              noteIds: [],
            },
          },
        },
      };
      await post(
        "sync/snapshot",
        {
          clientId: "lab",
          schemaVersion: 4,
          isPayloadEncrypted: true,
          reason: "initial",
          vectorClock: { lab: 1 },
          state: await encrypt(JSON.stringify(state), password),
        },
        token,
      );
      const dir = mkdtempSync(`${home}/state-`);
      expect(statSync(dir).mode & 0o777).toBe(0o700);
      const expected = writable
        ? { ...examples, ...writeExamples, ...extendedExamples }
        : examples;
      const openCode = client === "opencode";
      const environment = {
        SP_STATE_DIR: dir,
        SP_CLIENT_ID: randomUUID(),
        SP_ALLOW_DESTRUCTIVE_OPERATIONS: String(writable),
        SP_SYNC_URL: url,
        SP_SYNC_TOKEN: openCode ? "{env:LAB_TOKEN}" : "${LAB_TOKEN}",
        SP_ENCRYPTION_PASSWORD: openCode
          ? "{env:LAB_PASSWORD}"
          : "${LAB_PASSWORD}",
        SP_MODE: writable ? "read-write" : "read-only",
        NODE_TLS_REJECT_UNAUTHORIZED: "1",
      };
      const command = process.execPath;
      const args = [process.env.SP_LAB_ENTRY ?? resolve("dist/server.js")];
      const env = {
        HOME: home,
        XDG_CONFIG_HOME: home + "/.config",
        XDG_CACHE_HOME: home + "/.cache",
        XDG_DATA_HOME: home + "/.local/share",
        XDG_STATE_HOME: home + "/.local/state",
        XDG_RUNTIME_DIR: home,
        TMPDIR: home,
        HERMES_HOME: home,
        PYTHON_DOTENV_DISABLED: "1",
        PYTHONDONTWRITEBYTECODE: "1",
        PATH: process.env.PATH,
        LAB_TOKEN: token,
        LAB_PASSWORD: password,
        NODE_TLS_REJECT_UNAUTHORIZED: "1",
        OPENCODE_DISABLE_MODELS_FETCH: "1",
        OPENCODE_DISABLE_AUTOUPDATE: "1",
        NO_COLOR: "1",
      };
      const server = {
        type: "local",
        command: [command, ...args],
        environment,
        protocol: "legacy",
        codemode: false,
      };
      if (!openCode) {
        writeFileSync(
          `${home}/config.yaml`,
          JSON.stringify({
            mcp_servers: { sp: { command, args, env: environment } },
          }),
          { mode: 0o600 },
        );
        const output = await run(client, ["mcp", "test", "sp"], env, signal);
        const count = output.match(/Tools discovered: (\d+)/)?.[1];
        expect(Number(count)).toBe(Object.keys(expected).length);
      }
      async function hermesCall(name: string, input: object) {
        const out = await run(
          process.env.HERMES_PYTHON || "python3",
          [
            "-I",
            "-B",
            "-c",
            `
import json, sys
from tools.mcp_tool import discover_mcp_tools, shutdown_mcp_servers
from tools.registry import registry
try:
    names = discover_mcp_tools()
    catalog = [t['function'] for t in registry.get_definitions(names, quiet=True)]
    tool = 'mcp_sp_' + sys.argv[1]
    if tool not in names or len(catalog) != len(names):
        raise RuntimeError('HERMES_DISCOVERY')
    r = json.loads(registry.dispatch(tool, json.loads(sys.argv[2])))
    reply = json.loads(r.get('error') or r['result'])
    if 'structuredContent' in r and r['structuredContent'] != reply:
        raise RuntimeError('HERMES_RESULT')
    print(json.dumps({'catalog': catalog, 'reply': reply}))
finally:
    shutdown_mcp_servers()
`,
            name,
            JSON.stringify(input),
          ],
          env,
          signal,
        );
        return parseReply(out);
      }
      async function call(name: string, input: object) {
        const { catalog, reply } = openCode
          ? await openCodeCall(env, server, name, input, signal)
          : await hermesCall(name, input);
        checkCatalog(catalog, openCode ? "sp_" : "mcp_sp_", expected);
        return reply;
      }
      const projectId = "p";
      const task = { id: "t", title, projectId };
      expect(await call("get_task", examples.get_task)).toMatchObject({
        seq: 1,
        data: task,
      });
      // Both dates pass JSON Schema; the server must reject the reversed range.
      const { from, to } = examples.get_planner;
      expect(await call("get_planner", { from: to, to: from })).toMatchObject({
        error: { code: "INVALID_PARAMS" },
      });
      expect(await call("get_planner", examples.get_planner)).toMatchObject({
        seq: 1,
        data: { total: 0, items: [] },
      });
      const status = await call("sync_status", {});
      expect(status.data).toEqual({
        seq: 1,
        tasks: 1,
        projects: 1,
        tags: 0,
        ...(writable && { pending: [] }),
      });
      const before = await call("list_notes", { projectId });
      expect(before).toMatchObject({ seq: 1, data: { total: 0, items: [] } });
      if (!writable) return;
      const content = randomUUID();
      const created = await call("create_note", {
        projectId,
        content,
        expectedSeq: 1,
      });
      expect(created).toMatchObject({
        seq: 2,
        data: {
          status: "confirmed",
          id: expect.stringMatching(/\S/),
          operationId: expect.stringMatching(/\S/),
        },
      });
      const { id } = created.data;
      expect(await call("list_notes", { projectId })).toMatchObject({
        seq: 2,
        data: { total: 1, items: [{ id, projectId }] },
      });
      expect(await call("get_note", { id })).toMatchObject({
        seq: 2,
        data: { id, content, projectId },
      });
      const edited = content + " edited";
      expect(
        await call("update_note", { id, content: edited, expectedSeq: 1 }),
      ).toMatchObject({ error: { code: "CONFLICT" } });
      expect(await call("get_note", { id })).toMatchObject({
        seq: 2,
        data: { id, content, projectId },
      });
      expect(
        await call("update_note", { id, content: edited, expectedSeq: 2 }),
      ).toMatchObject({ seq: 3, data: { id, status: "confirmed" } });
      expect(await call("get_note", { id })).toMatchObject({
        seq: 3,
        data: { id, content: edited, projectId },
      });
      expect(await call("delete_note", { id, expectedSeq: 3 })).toMatchObject({
        seq: 4,
        data: { id, status: "confirmed" },
      });
      expect(await call("get_note", { id })).toMatchObject({
        error: { code: "NOT_FOUND" },
      });
      expect(await call("list_notes", { projectId })).toMatchObject({
        seq: 4,
        data: before.data,
      });
      expect(await call("sync_status", {})).toMatchObject({
        seq: 4,
        data: { ...status.data, seq: 4 },
      });
      expect(await call("get_task", examples.get_task)).toMatchObject({
        seq: 4,
        data: task,
      });
    } finally {
      rmSync(home, { recursive: true, force: true });
    }
  },
);
