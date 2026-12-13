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
parser.add_argument("--dec12", type=Path, help="Original Dec 12 frozen board.json for the optional archive checks")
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
                # Optional full private HTTP capture. No real requests, writes or replay API.
                if args.dec12 and case == "locked":
                    archive = args.dec12.read_bytes()
                    data["ncaamMarket"]["availableDates"] = ["2026-12-12", "2026-12-13"]

                    def dated(route):
                        if "date=2026-12-12" in route.request.url:
                            return route.fulfill(body=archive, content_type="application/json")
                        return offline(route)

                    page.route(origin + "/api/sport-public-data**", dated)
                    page.reload()
                    page.get_by_role("button", name="Projections", exact=True).first.click()
                    dates = page.get_by_label("View NCAAM projections", exact=True)
                    dates.select_option("2026-12-12")
                    slate = page.locator(".ncaamSlateTrial")
                    slate.get_by_text("Astra replay · Dec 12", exact=True).first.wait_for()
                    completed = slate.locator(".completedGames")
                    if completed.count() and not completed.evaluate("el => el.open"):
                        completed.locator(":scope > summary").click()
                    cards = slate.locator("article[data-game-id]")
                    assert cards.count() == 91
                    assert slate.get_by_text("Replay Primary", exact=True).count() == 3
                    assert slate.get_by_text("Market only · Ineligible", exact=True).count() == 2
                    assert cards.filter(has_text="Spread and score unavailable").count() == 20
                    assert slate.locator('[data-grade="Primary"]').count() == 0
                    cases = [
                        ("401924915", "+5.5", "+3.69", "75.9", "79.6", "56.02%", "56.08%"),
                        ("401924747", "+8.5", "+6.84", "65.3", "72.2", "55.10%", "56.01%"),
                        ("401925714", "+33.5", "+31.51", "71.5", "103.0", "55.59%", "57.70%"),
                        ("401909549", "+24.5", "+22.78", "72.4", "95.1", "55.74%", "Unavailable"),
                        ("401920205", None, None, None, None, None, None),
                    ]
                    for event, line, fair, away, home, market, combined in cases:
                        row = slate.locator(f'article[data-game-id="{event}"]').first
                        summary = row.inner_text()
                        assert "Astra replay · Dec 12" in summary
                        if line:
                            for value in [line, fair, away, home]:
                                assert value in summary, (width, event, value, summary)
                            tag = "Market only" if combined == "Unavailable" else "Replay Primary"
                            assert tag in summary
                        else:
                            assert "Spread and score unavailable" in summary
                            assert "Florida Atlantic Owls +10.5" not in summary
                        if width == 390:
                            row.get_by_role("button", name="Matchup details").click()
                            details = page.get_by_role("dialog")
                            details.wait_for()
                        else:
                            details = row
                        text = details.inner_text()
                        assert "Astra replay · Dec 12" in text
                        if line:
                            for value in [tag, market, combined, line, fair, away, home]:
                                assert value in text, (event, value, text)
                        else:
                            assert "Spread and score unavailable" in text and "Florida Atlantic Owls +10.5" not in text
                        if event == "401925714":
                            assert "Under 174.5" in text and "162.7" in text
                        if event == "401924915":
                            actual = details.locator(".actualFinalScore").inner_text()
                            assert "72" in actual and "66" in actual
                        if width == 390:
                            details.get_by_role("button", name="Back to slate").click()
                            details.wait_for(state="hidden")
                    assert page.evaluate("document.documentElement.scrollWidth <= window.innerWidth")
                    dates.select_option("2026-12-13")
                    slate.get_by_text("Primary", exact=True).first.wait_for()
                    assert "Astra replay" not in slate.inner_text()
                    page.get_by_role("button", name="Graded Plays", exact=True).first.click()
                    grades.get_by_text("Primary", exact=True).wait_for()
                    assert "Replay Primary" not in grades.inner_text()
                    print(width, "Dec 12 date navigation and full capture passed")
                assert not errors, errors
                page.close()
                print(width, case, "passed")
        browser.close()
finally:
    server.terminate()
    server.wait(timeout=10)
