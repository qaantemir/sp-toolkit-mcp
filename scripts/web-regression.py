"""Run the pinned Web profiles sequentially against an existing local Compose lab."""
import functools
import http.server
import pathlib
import subprocess
import sys
import tempfile
import threading

root = pathlib.Path(sys.argv[1]).resolve()
web = root / ".tmp/angular-dist/browser"
if not (web / "index.html").is_file():
    sys.exit("Build the pinned SP Web application first (docs/en/testing.md)")

profiles = """web-only ordering planner workspace base extended after-completion
mcp-completion archive-compress-tree archive-issue archive-tracking archive-tree
backlog bulk calendar calendar-edges extras folders habits keyboard lww metrics multi-web""".split()
selected = sys.argv[2:] or profiles
if not set(selected).issubset(profiles):
    sys.exit("Unknown Web profile")


class Handler(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *args):
        pass


logs = pathlib.Path(tempfile.mkdtemp(prefix="sp-web-"))
print(logs, flush=True)
handler = functools.partial(Handler, directory=str(web))
with http.server.ThreadingHTTPServer(("127.0.0.1", 4242), handler) as server:
    threading.Thread(target=server.serve_forever, daemon=True).start()
    for profile in selected:
        args = [] if profile == "base" else ["--" + profile]
        with (logs / (profile + ".log")).open("w") as log:
            result = subprocess.run(
                ["node", "scripts/browser.mjs", root, *args],
                stdout=log, stderr=subprocess.STDOUT, timeout=1200,
            )
        print(profile, result.returncode, flush=True)
        result.check_returncode()
