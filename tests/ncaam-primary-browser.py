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


def check_totals(container, width, saved=False):
    selector = ".ncaamCompactMarket:has(.ncaamMarketLabel:text-is('Total'))" if width == 390 else '[aria-label="Total forecast"]'
    totals = container.locator(selector)
    assert totals.locator(".nbaGrade, .projectionGradeBadge, .compactGrade, [data-grade]").count() == 0
    for text in totals.all_text_contents():
        assert not any(word in text.lower() for word in ("grade", "pending", "awaiting update")), text
    if saved:
        text = totals.inner_text()
        assert "Over 163" in text and "8.5 pt" in text, text
        if width != 390:
            assert "171.5" in text and "10.00 pt change" in text, text


def check_team_scores(card, width, case):
    if case == "settled":
        return
    summary = card.inner_text()
    if case == "fallback":  # market-only illustration, no saved team forecast
        assert "Team model projection" not in summary and "implied" in summary.lower()
        assert card.locator(".projectionAdjustment").count() == 0
        return
    # Gonzaga's +10 margin and +10 total imply no away change, +10 at home.
    # Winthrop's pregame team forecast differs from the 71.5 / 103 Astra illustration.
    missing = case == "unassigned"
    expected = [("84.0", ""), ("87.5", "↑ 10.0 pts")] if missing else [("65.5", "↓ 0.7 pts"), ("97.2", "↓ 7.7 pts")]
    assert "Team model projection" in summary and ("Astra implied" in summary) == (not missing), summary
    rows = card.locator(".ncaamCompactTeam" if width == 390 else ".nbaScoreBlock .nbaScore > div")
    assert rows.count() == 2
    for i, (score, adjustment) in enumerate(expected):
        row = rows.nth(i)
        assert row.locator("strong").first.evaluate("e => e.firstChild.textContent") == score
        changes = row.locator(".projectionAdjustment")
        assert changes.all_inner_texts() == ([adjustment] if adjustment else []), row.inner_text()
    if width == 390:
        assert card.locator(".ncaamCompactMarkets .projectionAdjustment").count() == 0
    else:
        assert card.locator('[aria-label="Spread forecast"] .projectionAdjustment').count() == 0
        total = card.locator('[aria-label="Total forecast"]')
        assert "Total adjustment" in total.inner_text()
        assert total.locator(".projectionAdjustment").inner_text() == ("↑ 10.0 pts" if missing else "↓ 8.4 pts")


def check_tile(card, width, primary, edge=None):
    image, border, fits = card.evaluate("""e => [
        getComputedStyle(e).backgroundImage, getComputedStyle(e).borderTopColor, e.scrollWidth <= e.clientWidth
    ]""")
    assert fits
    assert ("linear-gradient" in image) == primary, (width, image, card.inner_text())
    if primary:
        # Chromium may normalize "to top" to 0deg and omit the final stop position.
        assert image.startswith(("linear-gradient(0deg, rgb(0, 0, 0)", "linear-gradient(to top, rgb(0, 0, 0)")), image
        assert "rgb(19, 71, 127)" in image, image
    assert (border == "rgb(67, 157, 246)") == primary
    assert card.locator(".astraPrimaryBadge").count() == int(primary)
    assert card.get_by_text("Graded Play", exact=True).count() == int(primary)
    assert "Primary" not in card.inner_text()
    assert "replay" not in card.inner_text().lower()
    spread = card.locator(".ncaamCompactMarket").first if width == 390 else card.locator('[aria-label="Spread forecast"]')
    text = spread.inner_text()
    assert all(value not in text for value in ["Odds -", "Odds +", "home cover", "Projected", "-110"]), text
    assert text.count("pt edge") == int(edge is not None), text
    if edge:
        assert edge in text, (width, edge, text)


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
            for case in ["preview", "locked", "unpriced", "unassigned", "settled", "fallback", "watch", "ungraded"]:
                fixture = "locked" if case in ("watch", "ungraded") else case
                data = json.loads((args.boards/(fixture+".json")).read_bytes())
                if case in ("watch", "ungraded"):
                    # Hold the same edge constant to prove it never drives the highlight.
                    view = data["ncaamMarket"]["primarySpreads"][0]
                    view["grade"] = None
                    view["evaluation"]["score"]["classification"] = "Watch" if case == "watch" else "Below threshold"
                    data["ncaamMarket"]["primarySpreadRecords"] = []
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
                elif case in ("preview", "fallback", "watch", "ungraded"):
                    assert selected.count() == 0
                else:
                    selected.wait_for()
                    assert selected.count() == 1
                    assert "55.59%" in grades.inner_text() and "57.70%" in grades.inner_text()
                    assert "11%" in grades.inner_text()
                    spread = grades.locator('[aria-label="Spread grade"]')
                    assert spread.locator('[data-grade="Primary"]').inner_text() == "Graded Play"
                    assert "Primary" not in grades.inner_text()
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
                check_totals(card, width, case == "unassigned")
                check_team_scores(card, width, case)
                edge = None if case == "unassigned" else "1.67 pt edge" if case == "fallback" else "1.99 pt edge"
                check_tile(card, width, case in ("locked", "unpriced", "settled"), edge)
                if case == "unassigned":
                    assert "Unavailable" in card.inner_text()
                    assert card.locator('[aria-label="Spread forecast"] [data-grade]').count() == 0
                elif case in ("watch", "ungraded"):
                    assert ("Watch · Ungraded" if case == "watch" else "No grade") in card.inner_text()
                elif case == "preview":
                    card.get_by_text("Pending preview", exact=True).first.wait_for()
                elif case == "fallback":
                    card.get_by_text("Market only · Ineligible", exact=True).first.wait_for()
                else:
                    card.get_by_text("Graded Play", exact=True).first.wait_for()
                    for value in ["71.5", "103.0", "Winthrop Eagles +33.5", "1.99 pt edge", "Under 174.5", "162.7"]:
                        assert value in card.inner_text(), (case, width, value, card.inner_text())
                assert page.evaluate("document.documentElement.scrollWidth <= window.innerWidth")
                if width == 390:
                    card.get_by_role("button", name="Matchup details", exact=False).click()
                    dialog = page.get_by_role("dialog")
                    dialog.wait_for()
                    check_totals(dialog, 1280, case == "unassigned")
                    check_team_scores(dialog, 1280, case)
                    assert "Primary" not in dialog.inner_text()
                    if case in ("locked", "unpriced"):
                        spread = dialog.locator('[aria-label="Spread forecast"]').inner_text()
                        assert spread.count("1.99 pt edge") == 1 and "Odds -" not in spread and "home cover" not in spread, spread
                        assert "55.59%" in dialog.inner_text() and "57.70%" in dialog.inner_text()
                        assert "independent total" in dialog.inner_text().lower(), dialog.inner_text()
                    dialog.get_by_role("button", name="Back to slate").click()
                    dialog.wait_for(state="hidden")
                if case == "settled":
                    page.get_by_role("button", name="More", exact=True).first.click()
                    page.get_by_text("Records", exact=True).last.click()
                    page.get_by_text("Model and signal history", exact=True).click()
                    page.get_by_text("Graded Play · Spreads · v1", exact=True).wait_for()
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
                    slate.locator(".astraHistory").wait_for()
                    assert slate.inner_text().count("Astra replay · Dec 12") == 1
                    assert "never issued as pregame grades" in slate.locator(".astraHistory").inner_text()
                    completed = slate.locator(".completedGames")
                    if completed.count() and not completed.evaluate("el => el.open"):
                        completed.locator(":scope > summary").click()
                    cards = slate.locator("article[data-game-id]")
                    assert cards.count() == 91
                    check_totals(slate, width)
                    assert "Primary" not in slate.inner_text()
                    assert cards.locator(".astraPrimaryBadge").count() == 3
                    highlighted = cards.evaluate_all("""cards => cards
                        .filter(c => getComputedStyle(c).backgroundImage.includes('linear-gradient'))
                        .map(c => c.dataset.gameId).sort()""")
                    assert highlighted == ["401924747", "401924915", "401925714"]
                    assert cards.filter(has_text="replay").count() == 0
                    assert slate.get_by_text("Market only · Ineligible", exact=True).count() == 2
                    assert cards.filter(has_text="score unavailable").count() == 20
                    assert slate.locator('[data-grade="Primary"]').count() == 0
                    cases = [
                        ("401924915", "Washington State Cougars +5.5", "1.81 pt edge", "75.9", "79.6", "56.02%", "56.08%", True),
                        ("401924747", "Yale Bulldogs +8.5", "1.66 pt edge", "65.3", "72.2", "55.10%", "56.01%", True),
                        ("401925714", "Winthrop Eagles +33.5", "1.99 pt edge", "71.5", "103.0", "55.59%", "57.70%", True),
                        ("401920301", "North Dakota Fighting Hawks +10.5", "0.68 pt edge", "78.3", "88.2", "52.64%", "51.90%", False),
                        ("401909549", "Florida International Panthers +24.5", "1.72 pt edge", "72.4", "95.1", "55.74%", "Unavailable", False),
                        ("401920205", None, None, None, None, None, None, False),
                    ]
                    for event, line, edge, away, home, market, combined, primary in cases:
                        row = slate.locator(f'article[data-game-id="{event}"]').first
                        check_tile(row, width, primary, edge)
                        summary = row.inner_text()
                        if line:
                            for value in [line, away, home]:
                                assert value in summary, (width, event, value, summary)
                            if combined == "Unavailable":
                                assert "Market only" in summary
                        else:
                            assert "score unavailable" in summary.lower()
                            assert "Florida Atlantic Owls +10.5" not in summary
                        if width == 390:
                            row.get_by_role("button", name="Matchup details").click()
                            details = page.get_by_role("dialog")
                            details.wait_for()
                        else:
                            details = row
                        check_totals(details, 1280)
                        text = details.inner_text()
                        assert "replay" not in text.lower()
                        assert details.get_by_text("Graded Play", exact=True).count() == int(primary)
                        if line:
                            for value in [market, combined, line, edge, away, home]:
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
                    slate.get_by_text("Graded Play", exact=True).first.wait_for()
                    assert "Astra replay" not in slate.inner_text()
                    page.get_by_role("button", name="Graded Plays", exact=True).first.click()
                    grades.get_by_text("Graded Play", exact=True).wait_for()
                    assert "replay" not in grades.inner_text().lower()
                    assert grades.locator(".astraPrimaryBadge").count() == 0
                    print(width, "Dec 12 date navigation and full capture passed")
                assert not errors, errors
                page.close()
                print(width, case, "passed")
        browser.close()
finally:
    server.terminate()
    server.wait(timeout=10)
