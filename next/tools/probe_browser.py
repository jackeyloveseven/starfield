"""next/tools/probe_browser.py — which Chromium can this machine launch?

  python probe_browser.py

Prints the first launcher that works and the failure line of the others.
"""
from __future__ import annotations

import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
import uicheck_core as core  # noqa: E402
from playwright.sync_api import sync_playwright  # noqa: E402


def main() -> int:
    with sync_playwright() as pw:
        for label, kwargs in core.LAUNCH_ATTEMPTS:
            try:
                browser = pw.chromium.launch(**kwargs)
                print("OK   " + label + " " + browser.version)
                browser.close()
                return 0
            except Exception as exc:  # noqa: BLE001 - diagnostic probe
                print("FAIL " + label + " " + str(exc).splitlines()[0][:120])
    return 1


if __name__ == "__main__":
    raise SystemExit(main())
