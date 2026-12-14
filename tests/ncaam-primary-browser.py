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


def check_totals(container, saved=False):
    totals = container.locator('[aria-label="Total projection"], [aria-label="Total forecast"]')
    assert totals.count() > 0
    assert totals.locator(".nbaGrade, .astraPrimaryBadge, .projectionGradeBadge, .compactGrade, [data-grade]").count() == 0
    for text in totals.all_text_contents():
        assert not any(word in text.lower() for word in ("grade", "pending", "awaiting update")), text
    if saved:
        tile = container.locator('[aria-label="Total projection"]').inner_text()
        assert "Over 163" in tile and "8.5 pt edge" in tile and "171.5" not in tile, tile
        evidence = container.locator('[aria-label="Total forecast"]').text_content()
        assert "171.5" in evidence and "pt change" not in evidence, evidence


def implied_score(market, game_id):
    view = next((p for p in market["primarySpreads"] if p["gameId"] == game_id), {})
    return (view.get("evaluation") or {}).get("score")


def score_cells(score):
    return [f"{score[side + 'Points']:.1f}" for side in ("away", "home")]


def check_team_scores(card, case, market, game_id):
    summary = card.inner_text()
    assert card.locator(".projectionAdjustment").count() == 0
    assert all(t not in card.text_content() for t in ["↑", "↓", "Total adjustment", "market adjustment", "Hybrid input"])
    assert "Model " not in summary
    score = implied_score(market, game_id)
    if case == "settled":
        assert card.locator(".nflAstraMeta").inner_text().endswith("Final")
        assert card.locator(".nflAstraScore strong:nth-child(3)").all_inner_texts() == ["71", "103"]
    if case == "unassigned":
        assert "Team projection" in summary and "Astra implied" not in summary
        assert card.locator(".ncaamAstraPoints").all_inner_texts() == ["84.0", "87.5"]
        return
    label = "Market implied" if score["combinedHome"] is None else "Astra implied"
    assert label in summary
    assert card.locator(".ncaamAstraPoints").all_inner_texts() == score_cells(score)
    assert "posted total" in card.locator(":scope > details").text_content()
    if case not in ("fallback", "settled"):
        assert "Team model (away / home) · 65.5 / 97.2" in card.locator(":scope > details").text_content()


def check_tile(card, width, primary, edge=None, pending=False):
    image, border, fits = card.evaluate("""e => [
        getComputedStyle(e).backgroundImage, getComputedStyle(e).borderTopColor, e.scrollWidth <= e.clientWidth
    ]""")
    assert fits
    assert ("linear-gradient" in image) == primary, (width, image, card.inner_text())
    if primary:
        assert image.startswith("linear-gradient(115deg, rgb(12, 27, 51)"), image
        assert "rgb(16, 46, 85) 58%" in image and "rgb(19, 71, 127)" in image, image
        assert card.locator(".astraPrimaryBadge").evaluate("e=>e.offsetHeight < 30 && (innerWidth < 360 || e.parentElement.offsetHeight < 32)")
    else:
        assert card.evaluate("e=>getComputedStyle(e).backgroundColor") == "rgb(16, 29, 48)"
    assert (border == "rgb(67, 157, 246)") == primary
    assert card.locator(".astraPrimaryBadge").count() == int(primary)
    assert card.get_by_text("Graded Play", exact=True).count() == int(primary and not pending)
    if pending:
        assert card.locator(".astraPrimaryBadge").inner_text() == "Pending"
    assert "Primary" not in card.inner_text()
    assert "replay" not in card.inner_text().lower()
    spread = card.locator('[aria-label="Spread projection"]')
    text = spread.inner_text()
    assert all(value not in text for value in ["Odds -", "Odds +", "home cover", "Projected", "-110"]), text
    assert text.count("pt edge") == int(edge is not None), text
    if edge:
        assert edge in text, (width, edge, text)


parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument("boards", type=Path)
parser.add_argument("--chromium")
parser.add_argument("--dec12", type=Path, help="Original Dec 12 frozen board.json for the optional archive checks")
parser.add_argument("--dec13", type=Path, help="Dec 13 10:10 ET public board for the optional live-slate checks")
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
        for width in [390, 412, 1280, 320]:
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
                    if url.path == "/api/team-logos" and "labels=1" in url.query:
                        return route.fulfill(json={"logos": {}, "abbreviations": {
                            "2717": {"name": "Western Carolina Catamounts", "code": "WCU"},
                            "2016": {"name": "Alcorn State Braves", "code": "ALCN"},
                            "2737": {"name": "Winthrop Eagles", "code": "WIN"},
                            "155": {"name": "North Dakota Fighting Hawks", "code": "UND"},
                            "99": {"name": "Mismatched team", "code": "WRONG"},
                        }})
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
                assert "spreads only" in grades.locator(".nbaIntro").inner_text()
                assert grades.locator('[aria-label="Total grade"]').count() == 0
                selected = grades.get_by_text("Winthrop Eagles +33.5", exact=True)
                if case == "unassigned":
                    assert grades.locator('[aria-label="Spread grade"]').count() == 0
                    assert grades.locator("article").count() == 0
                    assert "No NCAAM spread grades" in grades.inner_text()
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
                check_totals(card, case == "unassigned")
                check_team_scores(card, case, data["ncaamMarket"], game_id)
                edge = None if case == "unassigned" else "1.67 pt edge" if case == "fallback" else "1.99 pt edge"
                pending_primary = case == "preview" and implied_score(data["ncaamMarket"], game_id)["classification"] == "Primary"
                check_tile(card, width, case in ("locked", "unpriced", "settled") or pending_primary, edge, pending_primary)
                if case == "unassigned":
                    assert "Unavailable" in card.inner_text()
                    assert card.locator('[aria-label="Spread forecast"] [data-grade]').count() == 0
                elif case in ("watch", "ungraded"):
                    assert "Pregame lock" in card.inner_text()
                elif case == "preview":
                    card.get_by_text("Pending", exact=True).first.wait_for()
                elif case == "fallback":
                    card.get_by_text("Market only · Ineligible", exact=True).first.wait_for()
                else:
                    card.get_by_text("Graded Play", exact=True).first.wait_for()
                    card.get_by_text("WIN +33.5", exact=True).wait_for()
                    for value in ["1.99 pt edge", "Under 174.5"]:
                        assert value in card.inner_text(), (case, width, value, card.inner_text())
                assert page.evaluate("document.documentElement.scrollWidth <= window.innerWidth")
                toggle = card.locator(":scope > details > summary")
                assert toggle.inner_text() == "Matchup details"
                toggle.focus()
                page.keyboard.press("Enter")
                card.locator(":scope > details[open]").wait_for()
                assert "Primary" not in card.inner_text()
                if case in ("locked", "unpriced"):
                    text = card.inner_text()
                    assert all(s in text for s in ["71.5", "103.0", "162.7", "WIN +33.5"]), text
                    assert text.count("1.99 pt edge") == 1 and "Odds -" not in text and "home cover" not in text, text
                    assert "55.59%" in text and "57.70%" in text and "independent total" in text.lower(), text
                    assert card.get_by_text("Graded Play", exact=True).count() == 1
                elif case in ("watch", "ungraded", "preview"):
                    assert {"watch": "Watch · Ungraded", "ungraded": "No grade", "preview": "Pending preview"}[case] in card.inner_text()
                toggle.click()
                if case == "settled":
                    page.get_by_role("button", name="More", exact=True).first.click()
                    page.get_by_text("Records", exact=True).last.click()
                    page.get_by_text("Model and signal history", exact=True).click()
                    page.get_by_text("Graded Play · Spreads · v1", exact=True).wait_for()
                    page.get_by_text("1 W · 0 L · 0 pushes · 0 pending", exact=True).first.wait_for()
                # Exercise observed missing-market and preview states with their own saved numbers.
                if args.dec13 and case == "preview":
                    data = json.loads(args.dec13.read_bytes())
                    page.clock.set_fixed_time("2026-12-13T15:24:15Z")
                    page.goto(origin + "/?sport=NCAAM&tab=Full+Slate")
                    cards = page.locator(".ncaamAstra")
                    cards.first.wait_for()
                    assert cards.count() == 28 and cards.locator(".astraPrimaryBadge").count() == 0
                    assert cards.locator(".projectionAdjustment").count() == 0
                    heading = page.locator(".nbaIntro h2")
                    assert heading.inner_text() == "NCAAM Projections"
                    assert heading.evaluate("""e => getComputedStyle(e).fontWeight === '700' &&
                        getComputedStyle(e.parentElement).borderBottomWidth === '0px' &&
                        e.getBoundingClientRect().top - document.querySelector('.fullSlateDateControl').getBoundingClientRect().bottom === 34""")
                    cards.get_by_text("WCU +27.5", exact=True).wait_for()
                    cards.get_by_text("ALCN +19.5", exact=True).wait_for()
                    saved = data["ncaamMarket"]["forecasts"]
                    rows = cards.evaluate_all("""els => Object.fromEntries(els.map(e => [e.dataset.gameId, {
                        scores: [...e.querySelectorAll('.ncaamAstraPoints')].map(t=>t.innerText),
                        body: e.innerText, fits: e.scrollWidth <= e.clientWidth
                    }]))""")
                    assert len(rows) == len(saved) == 28
                    for f in saved:
                        row = rows[f["gameId"]]
                        score = implied_score(data["ncaamMarket"], f["gameId"])
                        if score and min(score["awayPoints"], score["homePoints"]) > 0:
                            expected = score_cells(score)
                            label = "Market implied" if score["combinedHome"] is None else "Astra implied"
                        else:
                            expected = [f"{f[side + '_score']:.1f}" for side in ("away", "home")]
                            label = "Team projection"
                        assert row["fits"] and row["scores"] == expected, (width, f["gameId"], row, expected)
                        assert label in row["body"] and "Model " not in row["body"]
                    check_totals(page.locator(".ncaamSlateTrial"))
                    navy = page.locator('[data-game-id="401921246"]').first
                    check_tile(navy, width, False)
                    assert all(v in navy.inner_text() for v in ["Unavailable", "61.6", "68.6", "Under 133.5"])
                    assert "Team projection" in navy.inner_text()
                    lsu = page.locator('[data-game-id="401921705"]').first
                    market = data["ncaamMarket"]
                    forecast = next(f for f in market["forecasts"] if f["gameId"] == "401921705")
                    score = next(p for p in market["primarySpreads"] if p["gameId"] == "401921705")["evaluation"]["score"]
                    pending_primary = score["classification"] == "Primary"
                    check_tile(lsu, width, pending_primary, f"{abs(score['edge']):.2f} pt edge", pending_primary)
                    assert "Pending" in lsu.inner_text() and "LSU Tigers +10.5" in lsu.inner_text()
                    assert forecast["total_pick"] in lsu.inner_text()
                    assert lsu.locator(".ncaamAstraPoints").all_inner_texts() == score_cells(score)
                    lsu.locator(":scope > details > summary").click()
                    assert "Team model (away / home)" in lsu.inner_text()
                    assert all(f"{forecast[side + '_score']:.1f}" in lsu.inner_text() for side in ["away", "home"])
                    print(width, "Dec 13 saved Navy and LSU score rows passed")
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
                    assert cards.count() == 91 and cards.locator(".projectionAdjustment").count() == 0
                    check_totals(slate)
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
                            compact = {"401925714": "WIN +33.5", "401920301": "UND +10.5"}.get(event, line)
                            assert row.locator('[aria-label="Spread projection"] strong').get_attribute("title") == line
                            for value in [compact, away, home]:
                                assert value in summary, (width, event, value, summary)
                            if combined == "Unavailable":
                                assert "Market only" in summary
                        else:
                            assert "score unavailable" in summary.lower()
                            assert "Florida Atlantic Owls +10.5" not in summary
                        toggle = row.locator(":scope > details > summary")
                        toggle.click()
                        check_totals(row)
                        text = row.inner_text()
                        assert "replay" not in text.lower()
                        assert row.get_by_text("Graded Play", exact=True).count() == int(primary)
                        if line:
                            for value in [market, combined, compact, edge, away, home]:
                                assert value in text, (event, value, text)
                        else:
                            assert "Spread and score unavailable" in text and "Florida Atlantic Owls +10.5" not in text
                        if event == "401925714":
                            assert "Under 174.5" in text and "162.7" in text
                        if event == "401924915":
                            assert row.locator(".nflAstraScore strong:nth-child(3)").all_inner_texts() == ["72", "66"]
                        toggle.click()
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
