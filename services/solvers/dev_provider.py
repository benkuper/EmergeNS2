"""Run the checked solver adapter for a local development Lab."""

import os
from pathlib import Path
import re
from shutil import which
import subprocess
import sys
from tempfile import TemporaryDirectory

# Isolated Python mode excludes the script directory from imports.
sys.path.insert(0, str(Path(__file__).resolve().parent))
from socket_provider import REQUEST_LIMIT, process
from provider import solver_program

CACHE = Path(__file__).resolve().parents[2] / ".tools" / "dev-lab" / "solvers"


def solver_env(root):
    env = {"PATH": os.environ.get("PATH", os.defpath), "LC_ALL": "C"}
    for key in ("LAB_SOLVER_BIN", "LAB_SOLVER_LIB", "SYSTEMROOT", "TEMP", "TMP", "TMPDIR"):
        if key in os.environ:
            env[key] = os.environ[key]
    if "LAB_SOLVER_BIN" in env:
        if "LAB_SOLVER_LIB" in env:
            env["LD_LIBRARY_PATH"] = env["LAB_SOLVER_LIB"]
        return env
    if not sys.platform.startswith("linux"):
        return env
    env["PATH"] = str(root / "usr/bin") + os.pathsep + env["PATH"]
    libraries = sorted((root / "usr/lib").glob("*-linux-gnu*"))
    if libraries:
        env["LD_LIBRARY_PATH"] = os.pathsep.join(map(str, libraries))
    return env


def solver_versions(env):
    versions = {}
    for name, flag in (("z3", "-version"), ("msolve", "-h")):
        result = subprocess.run([solver_program(name), flag], env=env, stdout=subprocess.PIPE,
                                stderr=subprocess.STDOUT, text=True, timeout=3)
        match = re.search(r"\bversion\s+([\w.+-]+)", result.stdout, re.IGNORECASE)
        if result.returncode == 0 and match:
            versions[name] = match[1]
            continue
        # Older packaged msolve versions print usage with exit status 1 and omit the version.
        if name == "msolve" and result.returncode == 1 and "msolve library" in result.stdout and "LAB_SOLVER_BIN" in env:
            version = Path(env["LAB_SOLVER_BIN"], "msolve-version.txt")
            if version.is_file():
                versions[name] = version.read_text().strip()
                continue
        detail = result.stdout.strip()
        raise RuntimeError(f"Could not read the {name} version (exit {result.returncode}): {detail}")
    return versions


def download_solvers():
    # APT verifies downloads against its package index. Extract into a staging
    # directory so a failed download never leaves a half-installed tool cache.
    plan = subprocess.check_output(
        ["apt-get", "-s", "install", "--no-install-recommends", "z3", "msolve"],
        env={**os.environ, "LC_ALL": "C"}, text=True, timeout=15,
    )
    packages = {name: version for name, version in re.findall(
        r"^Inst (\S+)(?: \[[^\n]*?\])? \((\S+)", plan, re.MULTILINE,
    )}
    for name in ("z3", "msolve"):
        packages.setdefault(name, "")
    CACHE.parent.mkdir(parents=True, exist_ok=True)
    with TemporaryDirectory(prefix="solver-install-", dir=CACHE.parent) as temp:
        staging = Path(temp)
        root = staging / "root"
        subprocess.run(
            ["apt-get", "download", *(f"{name}={version}" if version else name
                                     for name, version in packages.items())],
            cwd=staging, stdout=sys.stderr, check=True, timeout=120,
        )
        for package in sorted(staging.glob("*.deb")):
            subprocess.run(["dpkg-deb", "-x", package, root], check=True, timeout=20)
        versions = solver_versions(solver_env(root))
        # A concurrent setup may already have published a working cache.
        try:
            root.rename(CACHE)
        except OSError:
            return solver_versions(solver_env(CACHE))
        return versions


def setup():
    try:
        return solver_versions(solver_env(CACHE))
    except (OSError, RuntimeError, subprocess.SubprocessError):
        if (not sys.platform.startswith("linux") or CACHE.exists()
                or not which("apt-get") or not which("dpkg-deb")):
            raise
        return download_solvers()


if __name__ == "__main__":
    try:
        if sys.argv[1:] == ["--setup"]:
            print(", ".join(f"{name} {version}" for name, version in setup().items()))
        elif not sys.argv[1:]:
            env = solver_env(CACHE)
            data = sys.stdin.buffer.read(REQUEST_LIMIT + 1)
            sys.stdout.buffer.write(process(data, env=env, versions=solver_versions(env)))
        else:
            sys.exit(2)
    except (OSError, RuntimeError, subprocess.SubprocessError) as error:
        sys.exit(str(error))
