"""next/tools/shoot_ui.py — visual evidence for next/src/ui.

  python shoot_ui.py [--out DIR]

Opens next/dist/ui/index.html in Edge/Chromium at four viewports and saves
screenshots (shell + one open panel per form factor). English stdout only.
"""
from __future__ import annotations

import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
import uicheck_core as core  # noqa: E402
from playwright.sync_api import sync_playwright  # noqa: E402

NEXT = HERE.parent
OUT = NEXT / "dist" / "ui"

SHOTS = [
    ("360x780", 360, 780, "planetarium"),
    ("412x915", 412, 915, "studio"),
    ("915x412", 915, 412, "hangar"),
    ("1440x900", 1440, 900, "settings"),
]


def main() -> int:
    out_dir = OUT
    if "--out" in sys.argv:
        out_dir = Path(sys.argv[sys.argv.index("--out") + 1])
    out_dir.mkdir(parents=True, exist_ok=True)
    url = core.find_page(OUT)
    with sync_playwright() as pw:
        browser, label = core.launch(pw)
        print("browser: " + label + " " + browser.version)
        for name, width, height, panel in SHOTS:
            ctx = browser.new_context(viewport={"width": width, "height": height},
                                      device_scale_factor=1, is_mobile=width < 600,
                                      has_touch=width < 600)
            page = ctx.new_page()
            page.goto(url)
            page.wait_for_function("() => document.documentElement.dataset.boot === 'ready'")
            page.wait_for_timeout(200)
            page.screenshot(path=str(out_dir / ("ui_shell_" + name + ".png")))
            page.evaluate("(id) => window.__SF_UI__.open(id)", panel)
            page.wait_for_timeout(450)
            page.screenshot(path=str(out_dir / ("ui_panel_" + panel + "_" + name + ".png")))
            print("  " + name + " shell + " + panel + " captured")
            ctx.close()
        browser.close()
    print("SHOTS OK -> " + str(out_dir))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
