"""One checked solver request per local socket connection."""
import json
from pathlib import Path
import os
import signal
import socketserver
import subprocess
import sys
import tempfile

SOCKET = Path(os.environ.get("LAB_SOLVER_SOCKET", "/run/emergens/socket/solver.sock"))
VERSIONS = Path("/opt/solver-versions.txt")
REQUEST_LIMIT = 1024 * 1024
RESPONSE_LIMIT = 4 * 1024 * 1024


def limits():
    import resource
    # Inherited by the provider and its solver processes.
    resource.setrlimit(resource.RLIMIT_CPU, (10, 10))
    resource.setrlimit(resource.RLIMIT_FSIZE, (8 * 1024 * 1024, 8 * 1024 * 1024))


def process(data, env=None, versions=None):
    options = {"start_new_session": True, "preexec_fn": limits} if os.name == "posix" else {}
    with tempfile.TemporaryFile() as output, subprocess.Popen(
        [sys.executable, "-I", "-B", str(Path(__file__).with_name("provider.py"))],
        stdin=subprocess.PIPE, stdout=output, stderr=subprocess.DEVNULL,
        env=env, **options,
    ) as child:
        try:
            child.communicate(data, timeout=13)
        except subprocess.TimeoutExpired:
            try:
                if os.name == "posix":
                    os.killpg(child.pid, signal.SIGKILL)
                else:
                    child.kill()
            except ProcessLookupError:
                pass
            child.communicate()
            return b'{"status":"unknown","reason":"Solver exceeded deadline"}'
        output.seek(0)
        stdout = output.read(RESPONSE_LIMIT + 1)
        if child.returncode != 0 or len(stdout) > RESPONSE_LIMIT:
            return b'{"status":"unknown","reason":"Solver process failed or exceeded its output limit"}'
        try:
            if versions is None:
                if not VERSIONS.is_file():
                    return stdout
                versions = dict(line.split(maxsplit=1) for line in VERSIONS.read_text().splitlines())
            result = json.loads(stdout)
            result["solverVersions"] = versions
            return json.dumps(result, allow_nan=False).encode()
        except (ValueError,TypeError):
            return b'{"status":"unknown","reason":"Invalid solver output"}'


class Handler(socketserver.StreamRequestHandler):
    def handle(self):
        self.request.settimeout(3)
        try:
            data = self.rfile.read(REQUEST_LIMIT + 1)
            if data == b"health\n":
                self.wfile.write(b"ready\n")
            elif len(data) > REQUEST_LIMIT:
                self.wfile.write(b'{"status":"unsupported","reason":"Request exceeds the input limit"}')
            elif data:
                self.wfile.write(process(data))
        except (BrokenPipeError, ConnectionResetError, TimeoutError):
            return


def health():
    import socket
    with socket.socket(socket.AF_UNIX, socket.SOCK_STREAM) as conn:
        conn.settimeout(1)
        conn.connect(str(SOCKET))
        conn.sendall(b"health\n")
        conn.shutdown(socket.SHUT_WR)
        with conn.makefile("rb") as response:
            if response.readline(16) != b"ready\n":
                sys.exit(1)


if __name__ == "__main__":
    if sys.argv[1:] == ["health"]:
        health()
    elif not sys.argv[1:]:
        os.umask(0o077)
        if SOCKET.is_socket():
            SOCKET.unlink()
        with socketserver.UnixStreamServer(str(SOCKET), Handler) as server:
            server.serve_forever()
    else:
        sys.exit(2)
