"""Offline production UI smoke. Supply the output directory of the SQLite regression tests."""
import argparse
import json
import os
from pathlib import Path
import subprocess
import time
from urllib.parse import urlsplit
from urllib.request import urlopen

from playwright.sync_api import sync_playwright

parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument("boards", type=Path)
parser.add_argument("--chromium")
parser.add_argument("--port", type=int, default=3295)
args = parser.parse_args()
root = Path(__file__).resolve().parents[1]
origin = f"http://127.0.0.1:{args.port}"
env = {"PATH": os.environ["PATH"], "HOME": os.environ["HOME"], "NEXT_TELEMETRY_DISABLED": "1"}
server = subprocess.Popen([str(root/"node_modules/.bin/next"), "start", "-H", "127.0.0.1", "-p", str(args.port)],
                          cwd=root, env=env, stdout=subprocess.DEVNULL)
try:
    for _ in range(100):
        if server.poll() is not None:
            raise RuntimeError("Next server exited")
        try:
            with urlopen(origin, timeout=1):
                break
        except OSError:
            time.sleep(.2)

    with sync_playwright() as pw:
        browser = pw.chromium.launch(executable_path=args.chromium, args=["--no-sandbox", "--disable-dev-shm-usage"])
        for width in [390, 1280]:
            for case in ["preview", "locked", "unpriced", "unassigned", "settled", "fallback"]:
                data = json.loads((args.boards/(case+".json")).read_bytes())
                page = browser.new_page(viewport={"width": width, "height": 870})
                page.set_default_timeout(8000)
                errors = []
                page.on("pageerror", lambda e: errors.append(str(e)))

                def offline(route):
                    url = urlsplit(route.request.url)
                    if url.hostname != "127.0.0.1":
                        return route.abort()
                    if url.path in ["/api/sport-public-data", "/api/ncaam-public-data"]:
                        return route.fulfill(json=data)
                    if url.path.startswith("/api/"):
                        return route.fulfill(status=503, json={"ok": False})
                    return route.continue_()

                page.route("**/*", offline)
                instant = "2026-12-14T02:45:01Z"
                if case in ["preview", "fallback"]:
                    instant = "2026-12-14T02:44:05Z"
                elif case == "settled":
                    instant = "2026-12-14T05:45:01Z"
                page.clock.set_fixed_time(instant)
                page.goto(origin+"/?sport=NCAAM&tab=Graded+Plays")
                grades = page.get_by_role("region", name="NCAAM Graded Plays")
                grades.wait_for()
                selected = grades.get_by_text("Winthrop Eagles +33.5", exact=True)
                if case == "unassigned":
                    assert grades.locator('[aria-label="Spread grade"]').count() == 0
                    assert "Model grade A" in grades.locator('[aria-label="Total grade"]').inner_text()
                elif case in ("preview", "fallback"):
                    assert selected.count() == 0
                else:
                    selected.wait_for()
                    assert selected.count() == 1
                    assert "55.59%" in grades.inner_text() and "57.70%" in grades.inner_text()
                    assert "11%" in grades.inner_text()
                    spread = grades.locator('[aria-label="Spread grade"]')
                    assert "Odds -110" in spread.inner_text()
                    assert "assumed" not in spread.inner_text().lower() and "Price unavailable" not in spread.inner_text()
                    assert "-110" not in spread.get_by_text("Spread line from ScoresAndOdds").inner_text()
                    if case == "unpriced":
                        receipt = data["ncaamMarket"]["primarySpreads"][0]["evaluation"]
                        assert receipt["odds"] is None and receipt["oddsBasis"] is None
                page.get_by_role("button", name="Projections", exact=True).first.click()
                game_id = data["ncaamMarket"]["games"][0]["Game ID"]
                card = page.locator(f'[data-game-id="{game_id}"]').first
                card.wait_for()
                if case == "unassigned":
                    assert "Unavailable" in card.inner_text()
                    assert card.locator('[aria-label="Spread forecast"] [data-grade]').count() == 0
                elif case == "preview":
                    card.get_by_text("Pending preview", exact=True).first.wait_for()
                elif case == "fallback":
                    card.get_by_text("Market only · Ineligible", exact=True).first.wait_for()
                else:
                    card.get_by_text("Primary", exact=True).first.wait_for()
                    for value in ["71.5", "103.0", "+31.51", "43.35%", "Odds -110", "Under 174.5", "162.7"]:
                        assert value in card.inner_text(), (case, width, value, card.inner_text())
                assert page.evaluate("document.documentElement.scrollWidth <= window.innerWidth")
                if width == 390:
                    card.get_by_role("button", name="Matchup details", exact=False).click()
                    dialog = page.get_by_role("dialog")
                    dialog.wait_for()
                    if case in ("locked", "unpriced"):
                        assert "Odds -110" in dialog.locator('[aria-label="Spread forecast"]').inner_text()
                        assert "55.59%" in dialog.inner_text() and "57.70%" in dialog.inner_text()
                        assert "independent total" in dialog.inner_text().lower(), dialog.inner_text()
                    dialog.get_by_role("button", name="Back to slate").click()
                    dialog.wait_for(state="hidden")
                if case == "settled":
                    page.get_by_role("button", name="More", exact=True).first.click()
                    page.get_by_text("Records", exact=True).last.click()
                    page.get_by_text("Model and signal history", exact=True).click()
                    page.get_by_text("Primary spreads · v1", exact=True).wait_for()
                    page.get_by_text("1 W · 0 L · 0 pushes · 0 pending", exact=True).first.wait_for()
                assert not errors, errors
                page.close()
                print(width, case, "passed")
        browser.close()
finally:
    server.terminate()
    server.wait(timeout=10)
