"""Shared plumbing for the Starfield Next verification suite (M6 build + test infra).

Every check script in next/tools and next/tests reports the same PASS/FAIL/SKIP rows
and honours one exit-code contract, so next/tools/verify_all.py can aggregate them:

    0  PASS      (SKIP is also 0: the check could not run because modules are not ready)
    1  FAIL
    2  usage or environment error
    3  SKIP / not-ready (reported as SKIP, never as FAIL)

stdout stays English-only. Internal exception text may contain paths; that is data.
"""

from __future__ import annotations

import json
import os
import shutil
import subprocess
import sys
import time
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any, Callable, Iterable, Sequence

PASS = "PASS"
FAIL = "FAIL"
SKIP = "SKIP"
WARN = "WARN"
ERROR = "ERROR"

TOOLS_DIR = Path(__file__).resolve().parent
NEXT_DIR = TOOLS_DIR.parent
REPO_DIR = NEXT_DIR.parent


def rel(path: Path | str, base: Path | None = None) -> str:
    """Path shown in reports: relative to next/ when possible."""
    p = Path(path).resolve()
    base = (base or NEXT_DIR).resolve()
    try:
        return p.relative_to(base).as_posix()
    except ValueError:
        return p.as_posix()


def read_json(path: Path) -> Any:
    return json.loads(Path(path).read_text(encoding="utf-8"))


def write_text(path: Path, text: str) -> None:
    path = Path(path)
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(text, encoding="utf-8", newline="\n")


def count_lines(path: Path) -> int:
    try:
        return len(Path(path).read_text(encoding="utf-8", errors="replace").splitlines())
    except OSError:
        return 0


def head(text: str, lines: int = 40) -> str:
    rows = [r for r in (text or "").splitlines() if r.strip()]
    return "\n".join(rows[:lines])


def tail(text: str, lines: int = 12) -> str:
    rows = [r for r in (text or "").splitlines() if r.strip()]
    return "\n".join(rows[-lines:])


def make_stdio_utf8() -> None:
    """Keep child-process text (build ids, box drawing) from crashing a GBK console."""
    for stream in (sys.stdout, sys.stderr):
        try:
            stream.reconfigure(encoding="utf-8", errors="replace")
        except (AttributeError, ValueError):
            pass


@dataclass
class Row:
    name: str
    status: str
    detail: str = ""
    ms: int = 0


@dataclass
class Report:
    title: str
    rows: list[Row] = field(default_factory=list)

    def add(self, name: str, status: str, detail: str = "", ms: int = 0) -> None:
        self.rows.append(Row(name, status, detail, ms))

    def check(self, name: str, cond: bool, detail: str = "", skip_detail: str = "") -> bool:
        """Record PASS/FAIL from a boolean; skip_detail turns the row into SKIP."""
        if skip_detail:
            self.add(name, SKIP, skip_detail)
            return True
        self.add(name, PASS if cond else FAIL, detail)
        return bool(cond)

    def count(self, status: str) -> int:
        return sum(1 for r in self.rows if r.status == status)

    @property
    def ok(self) -> bool:
        return self.count(FAIL) == 0 and self.count(ERROR) == 0

    def summary_line(self) -> str:
        parts = [f"{self.count(s)} {s}" for s in (PASS, FAIL, SKIP, WARN, ERROR) if self.count(s)]
        return "SUMMARY: " + ", ".join(parts)

    def emit(self, stream: Any = sys.stdout) -> None:
        width = max([len(r.name) for r in self.rows] + [12])
        print(f"== {self.title} ==", file=stream)
        for row in self.rows:
            ms = f"{row.ms:5d} ms" if row.ms else "        "
            line = f"[{row.status:<5}] {row.name:<{width}} {ms}"
            if row.detail:
                line += f"  {row.detail}"
            print(line, file=stream)
        print(self.summary_line(), file=stream)


@dataclass
class CmdResult:
    code: int
    out: str
    err: str
    timed_out: bool = False

    @property
    def combined(self) -> str:
        return (self.out or "") + ("\n" + self.err if self.err else "")


def run_cmd(
    cmd: Sequence[str],
    cwd: Path | str | None = None,
    timeout: float = 300.0,
    env: dict[str, str] | None = None,
    stdin_text: str | None = None,
) -> CmdResult:
    """Run a child process with a hard timeout; never raises on child failure."""
    child_env = dict(os.environ)
    child_env["PYTHONIOENCODING"] = "utf-8"
    if env:
        child_env.update(env)
    try:
        proc = subprocess.run(
            list(cmd),
            cwd=str(cwd) if cwd else None,
            capture_output=True,
            text=True,
            encoding="utf-8",
            errors="replace",
            timeout=timeout,
            env=child_env,
            input=stdin_text,
        )
        return CmdResult(proc.returncode, proc.stdout or "", proc.stderr or "")
    except subprocess.TimeoutExpired as exc:
        out = (exc.stdout or "") if isinstance(exc.stdout, str) else ""
        err = (exc.stderr or "") if isinstance(exc.stderr, str) else ""
        return CmdResult(124, out, err + f"\nTIMEOUT after {timeout}s", timed_out=True)
    except OSError as exc:
        return CmdResult(127, "", f"cannot execute {cmd[0]}: {exc}")


def playwright_available() -> bool:
    try:
        import importlib.util

        return importlib.util.find_spec("playwright") is not None
    except Exception:
        return False


CHROME_CANDIDATES = (
    Path(os.environ.get("ProgramFiles", r"C:\Program Files")) / "Google/Chrome/Application/chrome.exe",
    Path(os.environ.get("ProgramFiles(x86)", r"C:\Program Files (x86)")) / "Google/Chrome/Application/chrome.exe",
    Path(os.environ.get("ProgramFiles", r"C:\Program Files")) / "Microsoft/Edge/Application/msedge.exe",
    Path(os.environ.get("ProgramFiles(x86)", r"C:\Program Files (x86)")) / "Microsoft/Edge/Application/msedge.exe",
)


def launch_chromium(playwright: Any, headless: bool = True) -> Any:
    """Launch a local Chromium build: installed Chrome channel first, then an exe path."""
    errors = []
    try:
        return playwright.chromium.launch(channel="chrome", headless=headless)
    except Exception as exc:  # channel not installed
        errors.append(f"channel=chrome: {exc}")
    for exe in CHROME_CANDIDATES:
        if exe.exists():
            try:
                return playwright.chromium.launch(executable_path=str(exe), headless=headless)
            except Exception as exc:
                errors.append(f"{exe}: {exc}")
    try:
        return playwright.chromium.launch(headless=headless)
    except Exception as exc:
        errors.append(f"default chromium: {exc}")
    raise RuntimeError("no usable Chromium found; " + " | ".join(errors[:4]))


class SelfTest:
    """Tiny harness shared by the --self-test modes of every M6 script."""

    def __init__(self, title: str) -> None:
        self.report = Report(title)
        self.started = time.perf_counter()

    def check(self, name: str, cond: bool, detail: str = "", skip_detail: str = "") -> bool:
        return self.report.check(name, cond, detail, skip_detail)

    def skip(self, name: str, detail: str) -> None:
        self.report.add(name, SKIP, detail)

    def finish(self, stream: Any = sys.stdout) -> int:
        self.report.emit(stream)
        elapsed = int((time.perf_counter() - self.started) * 1000)
        verdict = "SELF-TEST PASS" if self.report.ok else "SELF-TEST FAIL"
        print(f"{verdict} ({elapsed} ms, {len(self.report.rows)} checks)", file=stream)
        return 0 if self.report.ok else 1


def print_header(text: str, stream: Any = sys.stdout) -> None:
    print(f"== {text} ==", file=stream)


def temp_root(prefix: str) -> Path:
    """A fresh scratch directory; callers may keep it on failure for inspection."""
    import tempfile

    return Path(tempfile.mkdtemp(prefix=f"sf-next-{prefix}-"))


def rm_quietly(path: Path) -> None:
    """Remove a scratch directory. Only ever called on paths built by temp_root()."""
    path = Path(path).resolve()
    temp = Path(os.environ.get("TEMP") or os.environ.get("TMP") or ".").resolve()
    if temp not in path.parents and path.parent != temp:
        raise RuntimeError(f"refusing to remove non-scratch path: {path}")
    if path.exists():
        shutil.rmtree(path, ignore_errors=True)


def python_exe() -> str:
    return sys.executable


def node_exe() -> str:
    return shutil.which("node") or "node"
