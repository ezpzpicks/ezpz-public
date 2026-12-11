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
    no_line={**f,"playerId":"9999998","rank":2,"player":"Second Guard","market":"Points"}
    (site/"data/nba-prop-editorial.json").write_text(json.dumps([f,no_line,q,second]))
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
                    assert len(json.load(r)["rows"])==2
                break
            except OSError: time.sleep(.3)
        with sync_playwright() as pw:
            b=pw.chromium.launch(executable_path=os.environ.get("CHROMIUM_PATH"),args=["--no-sandbox"])
            for width in [320,375,1366]:
                page=b.new_page(viewport={"width":width,"height":900})
                def offline(route):
                    u=route.request.url
                    if not u.startswith(base): return route.abort()
                    if "/api/team-logos" in u:return route.fulfill(json={"logos":{"new york knicks":"/ezpz_logo.png"}})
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
                card.get_by_text("↑ with Over",exact=True).first.wait_for()
                card.get_by_text("Why it fits",exact=True).press("Enter")
                card.get_by_text(f["caveat"],exact=True).wait_for()
                card.get_by_text("Sources and review").press("Space")
                assert card.get_by_role("link",name="Scouting reference").get_attribute("href")==f["source"]
                card.locator("summary").filter(has_text="Line details").press("Enter")
                assert card.get_by_text("Verified main line",exact=False).count()==2
                page.get_by_text("No confirmed line",exact=True).wait_for()
                assert card.evaluate("(e)=>e.scrollWidth<=e.clientWidth && e.getBoundingClientRect().right<=innerWidth")
                if os.environ.get("NBA_SCREEN_DIR"):card.screenshot(path=str(Path(os.environ["NBA_SCREEN_DIR"])/f"nba-{width}.png"))
                page.get_by_label("Game date").fill("2025-12-02")
                page.get_by_text("No reviewed matchup findings for this date.").wait_for()
                page.close()
            b.close()
    finally:
        os.killpg(server.pid,signal.SIGTERM)
        server.wait(timeout=20)
