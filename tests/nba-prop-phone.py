"""Temporary Next site, synthetic NBA data, local browser only."""
from pathlib import Path
from tempfile import TemporaryDirectory
from urllib.request import urlopen
from playwright.sync_api import sync_playwright
import json,os,shutil,socket,subprocess,time,signal

root=Path(__file__).resolve().parents[1]
with TemporaryDirectory() as tmp:
    site=Path(tmp)/"site"
    shutil.copytree(root,site,ignore=shutil.ignore_patterns(".git","node_modules",".next","*.tsbuildinfo"))
    (site/"node_modules").symlink_to((root/"node_modules").resolve())
    def fixture(name):
        s=(site/"tests/fixtures/nba-props"/(name+".json")).read_text()
        return json.loads(s.replace("2026-11-30","2025-11-30").replace("2026-12-01","2025-12-01"))
    f,q=fixture("finding"),fixture("quote")
    second={**q,"threshold":7.5,"receipt":"second","observedAt":"2025-11-30T16:01:00Z","capturedAt":"2025-11-30T16:00:00Z"}
    no_line={**f,"playerId":"9999998","rank":2,"player":"Second Guard","market":"Made threes",
             "why":"Made threes Under lean. "+f["why"]}
    only_scout={**no_line,"eventId":"0022600998","date":"2025-12-02","tip":"2025-12-03T00:00:00Z"}
    # Client-facing result of a signed pick with a later, different book quote.
    signed={**f,"player":"Signed Guard","playerId":"9999997","rank":3,
            "workPick":{"side":"Under","line":7.5,"book":"DraftKings","basis":"Reported","status":"Win",
                        "actual":6,"source":"https://example.com/result"}}
    later={**second,"playerId":signed["playerId"],"threshold":8.5,"book":"FanDuel"}
    entries=[f,no_line,only_scout,q,second]
    ledger=site/"data/nba-prop-editorial.json"
    ledger.write_text(json.dumps(entries))
    (site/"data/nba-editorial-line-reviews.json").write_text("[]")
    (site/"data/nba-prop-withdrawals.json").write_text("[]")
    with socket.socket() as sock:
        sock.bind(("127.0.0.1",0))
        port=sock.getsockname()[1]
    base=f"http://127.0.0.1:{port}"
    server=subprocess.Popen([str(site/"node_modules/.bin/next"),"dev","--hostname","127.0.0.1","--port",str(port)],cwd=site,start_new_session=True,stdout=subprocess.DEVNULL)
    try:
        for _ in range(100):
            try:
                with urlopen(base+"/api/nba-analyst-picks?date=2025-11-30",timeout=10) as r:
                    body=json.load(r)
                    assert [row["player"] for row in body["rows"]]==["Fixture Guard"]
                    assert "Second Guard" not in json.dumps(body)
                break
            except OSError: time.sleep(.3)
        else: raise RuntimeError("NBA scouting API never became ready")
        with sync_playwright() as pw:
            b=pw.chromium.launch(executable_path=os.environ.get("CHROMIUM_PATH"),args=["--no-sandbox"])
            restore_pages=[]
            for width in [320,375,1366]:
                page=b.new_page(viewport={"width":width,"height":900})
                def offline(route):
                    u=route.request.url
                    if not u.startswith(base): return route.abort()
                    if "/api/team-logos" in u:return route.fulfill(json={"logos":{"new york knicks":"/ezpz_logo.png"}})
                    if "/api/nba-analyst-picks?date=2025-11-30" in u:
                        upstream=route.fetch()
                        payload=upstream.json()
                        payload["rows"].append(signed)
                        payload["observations"].append(later)
                        return route.fulfill(response=upstream,json=payload)
                    if "/api/" in u and "/api/nba-analyst-picks" not in u:return route.fulfill(status=503,json={"ok":False})
                    return route.continue_()
                page.route("**/*",offline)
                page.goto(base+"/?sport=NBA&tab=Player+Props&date=2025-11-30",wait_until="domcontentloaded")
                page.get_by_role("heading",name="NBA Player Props",exact=True).wait_for()
                nav=page.get_by_role("navigation",name="Main navigation")
                more=nav.get_by_role("button",name="More",exact=True)
                more.press("Enter")
                page.locator("#ez-more-menu").get_by_role("button",name="Player Props",exact=True).click()
                card=page.locator("article").filter(has_text="Fixture Guard")
                card.locator("img[alt='New York Knicks logo']").wait_for()
                assert card.locator(".quote strong").inner_text()=="7.5"
                card.locator(".quote").get_by_text("Scouting Over lean",exact=True).wait_for()
                card.get_by_text("↑ with Over",exact=True).first.wait_for()
                card.get_by_text("Why it fits",exact=True).press("Enter")
                card.get_by_text(f["caveat"],exact=True).wait_for()
                card.get_by_text("Sources and review").press("Space")
                assert card.get_by_role("link",name="Scouting reference").get_attribute("href")==f["source"]
                card.locator("summary").filter(has_text="Line details").press("Enter")
                assert card.get_by_text("Verified main line",exact=False).count()==2
                assert page.locator("article").count()==2
                assert not page.get_by_text("Second Guard",exact=True).count()
                work=page.locator("article").filter(has_text="Signed Guard")
                assert work.locator(".quote strong").inner_text()=="Under 7.5"
                for text in ["Work Pick","DraftKings","Reported"]:
                    work.locator(".quote").get_by_text(text,exact=True).wait_for()
                assert work.locator(".quote").get_by_role("link",name="6").get_attribute("href")=="https://example.com/result"
                assert "Win:" in work.locator(".quote").inner_text()
                assert "8.5" not in work.inner_text() and "Scouting" not in work.locator(".quote").inner_text()
                work.locator("img[alt='New York Knicks logo']").wait_for()
                assert card.locator(".quote strong").evaluate("e=>getComputedStyle(e).fontSize")==work.locator(".quote strong").evaluate("e=>getComputedStyle(e).fontSize")
                for checked in [card,work]:
                    assert checked.evaluate("(e)=>e.scrollWidth<=e.clientWidth && e.getBoundingClientRect().right<=innerWidth")
                if os.environ.get("NBA_SCREEN_DIR"):card.screenshot(path=str(Path(os.environ["NBA_SCREEN_DIR"])/f"nba-{width}.png"))
                page.get_by_label("Game date").fill("2025-12-02")
                page.get_by_text("No player props with a sourced line for this date.").wait_for()
                if width==320:
                    page.close()
                    continue
                page.get_by_label("Game date").fill("2025-11-30")
                card.wait_for()
                restore_pages.append(page)
            restored={**q,"playerId":no_line["playerId"],"market":no_line["market"],"receipt":"reported-zero",
                      "status":"reported-main","threshold":0}
            restored.pop("capturedAt")
            restored.pop("thesis")
            ledger.write_text(json.dumps([*entries,restored]))
            for _ in range(60):
                with urlopen(base+"/api/nba-analyst-picks?date=2025-11-30",timeout=10) as r:
                    if len(json.load(r)["rows"])==2: break
                time.sleep(.25)
            else: raise RuntimeError("NBA sourced line never restored the finding")
            for page in restore_pages:
                page.evaluate("window.dispatchEvent(new Event('refresh-nba-scouting'))")
                line=page.locator("article").filter(has_text="Second Guard").get_by_role("region",name="Book line history")
                line.get_by_text("0",exact=True).wait_for()
                line.get_by_text("Reported",exact=True).wait_for()
                line.locator(".quote").get_by_text("Scouting Under lean",exact=True).wait_for()
                page.close()
            b.close()
            print("PASS: shared NBA quote style and pinned signed Under, explicit Over and Under leans, private unlined finding, empty date, and reported zero restoration at phone and desktop widths")
    finally:
        os.killpg(server.pid,signal.SIGTERM)
        server.wait(timeout=20)
