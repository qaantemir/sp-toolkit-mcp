"""G8 catalog preflight. Only agent-isolated.mjs uses the private pipe mode."""
import http.server
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
import threading


def inside(client, profile, mode, run=False):
    env = {
        "SP_MODE": "read-only" if mode == "RO" else "read-write",
        "SP_TOOL_PROFILE": profile, "SP_CLIENT_ID": "isolated-catalog-test",
        "SP_ALLOW_DESTRUCTIVE_OPERATIONS": str(mode in ("D", "X")).lower(),
        "SP_EXCLUSIVE_WRITER": str(mode == "X").lower(),
        "SP_SYNC_URL": "http://127.0.0.1:19876",
        "SP_SYNC_TOKEN": "synthetic-only", "SP_ENCRYPTION_PASSWORD": "offline-only",
        "NODE_TLS_REJECT_UNAUTHORIZED": "1", "HOME": "/work",
    }
    command = ["/node", "/pkg/node_modules/.bin/sp-toolkit-mcp"]
    with subprocess.Popen(command, env=env, stdin=subprocess.PIPE, stdout=subprocess.PIPE,
                          text=True) as server:
        def send(method, params, ident=None):
            message = dict(jsonrpc="2.0", method=method, params=params)
            if ident is not None:
                message["id"] = ident
            print(json.dumps(message), file=server.stdin, flush=True)
            if ident is not None:
                return json.loads(server.stdout.readline())["result"]
        send("initialize", dict(protocolVersion="2025-03-26", capabilities={},
                               clientInfo=dict(name="preflight", version="1")), 1)
        send("notifications/initialized", {})
        catalog = send("tools/list", {}, 2)
        server.stdin.close()
    prefix = "sp_" if client == "opencode" else "mcp__sp__"
    expected = {prefix + t["name"]: t for t in catalog["tools"]}
    if not expected or catalog.get("nextCursor") or len(expected) != len(catalog["tools"]):
        raise RuntimeError("invalid stdio catalog")
    received = threading.Event()
    offered = []
    model = "deepseek-v4.1-flash"
    if run:
        prompt = json.loads(input())["prompt"]
        command = ["python", "/preflight.py", "--stdio"]
        env = {}

    def differences(tools):
        names = {t["name"] for t in tools}
        changed = 0
        for tool in tools:
            if tool["name"] not in expected:
                continue
            ref = expected[tool["name"]]
            schema, original = tool["parameters"], ref["inputSchema"]
            if (schema.get("properties", {}).keys() != original.get("properties", {}).keys()
                    or set(schema.get("required", [])) != set(original.get("required", []))
                    or ref["description"] not in tool.get("description", "")):
                changed += 1
        return dict(missing=len(expected.keys() - names), extra=len(names - expected.keys()),
                    changed=changed, duplicates=len(tools)-len(names))

    class Capture(http.server.BaseHTTPRequestHandler):
        def log_message(self, *args):
            pass

        def do_POST(self):
            size = int(self.headers.get("Content-Length", 0))
            if run and self.path == "/stdio" and 0 < size < 1_000_000:
                return self.forward("mcp", json.loads(self.rfile.read(size)))
            if self.path == "/v1/chat/completions" and 0 < size < 4_000_000:
                data = json.loads(self.rfile.read(size))
                if data.get("model") == model and data.get("tools"):
                    offered[:] = [t["function"] for t in data["tools"]]
                    received.set()
                    if run and not any(differences(offered).values()):
                        return self.forward("provider", data)
            self.send_error(403)

        def forward(self, kind, body):
            print(json.dumps({kind: body}), flush=True)
            reply = json.loads(input())
            raw = reply["body"].encode()
            self.send_response(reply["status"])
            self.send_header("Content-Type", reply["type"])
            self.send_header("Content-Length", str(len(raw)))
            self.end_headers()
            self.wfile.write(raw)

    with http.server.HTTPServer(("127.0.0.1", 8181), Capture) as capture:
        threading.Thread(target=capture.serve_forever, daemon=True).start()
        endpoint = f"http://127.0.0.1:{capture.server_port}/v1"
        if not run:
            prompt = "Проверь синхронизацию."
        if client == "opencode":
            config = {
                "providers": {"lab": {"package": "@ai-sdk/openai-compatible",
                    "settings": {"baseURL": endpoint, "apiKey": "offline"},
                    "models": {model: {"name": model}}}},
                "permissions": [{"action": "*", "resource": "*", "effect": "deny"},
                                {"action": "sp_*", "resource": "*", "effect": "allow"}],
                "mcp": {"servers": {"sp": {"type": "local", "command": command,
                                            "environment": env, "codemode": False}}},
            }
            Path("opencode.json").write_text(json.dumps(config))
            args = ["opencode", "--standalone", "run", "--archived", "--format", "json",
                    "--model", "lab/" + model, "--", prompt]
        else:
            config = {"tools": {"tool_search": {"enabled": "off"}},
                      "mcp_servers": {"sp": {"command": command[0], "args": command[1:], "env": env}}}
            Path("config.yaml").write_text(json.dumps(config))
            os.environ.update(HERMES_HOME="/work", OPENCODE_GO_BASE_URL=endpoint,
                              OPENCODE_GO_API_KEY="offline")
            args = ["/venv/bin/python", "/venv/bin/hermes", "chat", "--quiet", "--ignore-rules",
                    "--provider", "opencode-go", "--model", model, "--toolsets", "sp", "--query=" + prompt]
        while run:
            result = subprocess.run(args, stdin=subprocess.DEVNULL, capture_output=True, timeout=120)
            if result.returncode or not received.is_set():
                return 1
            if client == "hermes":
                import sqlite3
                with sqlite3.connect("file:state.db?mode=ro", uri=True) as db:
                    text, tokens, session = db.execute("""SELECT content, input_tokens + output_tokens, sessions.id
                        FROM messages JOIN sessions ON sessions.id = messages.session_id
                        WHERE role='assistant' AND tool_calls IS NULL ORDER BY messages.id DESC LIMIT 1""").fetchone()
            else:
                text, tokens = "", 0
                for line in result.stdout.splitlines():
                    event = json.loads(line)
                    if event.get("sessionID"):
                        session = event["sessionID"]
                    if event["type"] == "error":
                        return 1
                    if event["type"] == "step_start":
                        text = ""
                    if event["type"] == "text":
                        text += event["part"]["text"]
                    if event["type"] == "step_finish":
                        usage = event["part"]["tokens"]
                        tokens += sum(usage[k] for k in ("input", "output", "reasoning")) + sum(usage["cache"].values())
            if not text.strip() or not tokens:
                return 1
            print(json.dumps({"result": {"text": text.strip(), "tokens": tokens}}), flush=True)
            followup = json.loads(input())["followup"]
            received.clear()
            if client == "hermes":
                args = [*args[:-1], "--resume", session, "--query=" + followup]
            else:
                args = [*args[:-2], "--session", session, "--", followup]
        with subprocess.Popen(args, stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL,
                              stderr=subprocess.DEVNULL) as proc:
            try:
                while not received.wait(.1) and proc.poll() is None:
                    pass
            finally:
                proc.kill()
    diff = differences(offered)
    print(json.dumps(dict(client=client, profile=profile, mode=mode, stdio=len(expected),
                          captured=received.is_set(), offered=len(offered), **diff)), flush=True)
    return 0 if received.is_set() and not any(diff.values()) else 1


if __name__ == "__main__":
    if sys.argv[1] == "--stdio":
        import http.client
        for line in sys.stdin:
            conn = http.client.HTTPConnection("127.0.0.1", 8181, timeout=120)
            conn.request("POST", "/stdio", body=line.encode())
            response = conn.getresponse()
            if response.status != 200:
                sys.exit(1)
            message = response.read()
            if message:
                print(message.decode(), flush=True)
            conn.close()
        sys.exit(0)
    if sys.argv[1] == "--inside":
        if Path(__file__) != Path("/preflight.py"):
            sys.exit("sandbox required")
        sys.exit(inside(*sys.argv[2:]))
    if len(sys.argv) == 2:
        failed = False
        for client in ("opencode", "hermes"):
            for profile in ("minimal", "standard", "full"):
                for mode in ("RO", "RW", "D", "X"):
                    result = subprocess.run([sys.executable, __file__, sys.argv[1], client, profile, mode])
                    failed |= result.returncode != 0
        sys.exit(int(failed))
    run = sys.argv[1] == "--isolated"
    if run and (sys.stdin.isatty() or sys.stdout.isatty()):
        sys.exit("private pipes required")
    install, client, profile, mode = sys.argv[2:] if run else sys.argv[1:]
    if client not in ("opencode", "hermes") or profile not in ("minimal", "standard", "full") or mode not in ("RO", "RW", "D", "X"):
        sys.exit("invalid client, profile or access mode")
    args = ["bwrap", "--unshare-all", "--die-with-parent", "--new-session", "--clearenv",
            "--ro-bind", "/usr", "/usr", "--symlink", "usr/lib", "/lib64", "--symlink", "usr/lib", "/lib",
            "--symlink", "usr/bin", "/bin", "--dev", "/dev", "--proc", "/proc", "--tmpfs", "/tmp",
            "--tmpfs", "/work", "--chdir", "/work", "--setenv", "HOME", "/work",
            "--setenv", "PATH", "/usr/bin", "--setenv", "LANG", "C.UTF-8",
            "--ro-bind", shutil.which("node"), "/node",
            "--ro-bind", str(Path(install).resolve() / "node_modules"), "/pkg/node_modules",
            "--ro-bind", str(Path(__file__).resolve()), "/preflight.py"]
    if client == "hermes":
        src = str(Path(os.environ["SP_HERMES_SRC"]).resolve())
        args += ["--ro-bind", str(Path(os.environ["SP_HERMES_VENV"]).resolve()), "/venv",
                 "--ro-bind", src, src]
    args += ["python", "/preflight.py", "--inside", client, profile, mode]
    if run:
        os.execvp("bwrap", args + ["run"])
    sys.exit(subprocess.run(args, stdin=subprocess.DEVNULL, timeout=45).returncode)
