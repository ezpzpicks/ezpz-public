"""Run against a temporary site copy, with synthetic fixtures and no external resources."""
from datetime import datetime,timedelta,timezone
from pathlib import Path
from zoneinfo import ZoneInfo
import json,os,subprocess,tempfile,time,shutil,signal,socket
from urllib.request import urlopen
from urllib.parse import urlsplit
from playwright.sync_api import sync_playwright

root=Path(__file__).resolve().parents[1]
with tempfile.TemporaryDirectory() as d:
    site=Path(d)/"site"
    shutil.copytree(root,site,ignore=shutil.ignore_patterns(".git",".next","node_modules","*.tsbuildinfo"))
    (site/"node_modules").symlink_to((root/"node_modules").resolve())
    now=datetime.now(timezone.utc)
    stamp=lambda dt:dt.isoformat()
    start=now+timedelta(hours=2)
    date=start.astimezone(ZoneInfo("America/New_York")).date().isoformat()
    other=(start+timedelta(days=1)).astimezone(ZoneInfo("America/New_York")).date().isoformat()
    contract=dict(eventId=f"{date[:4]}_11_CLE_TB",playerId="00-9999001",team="CLE",side="Over",line=3.5,market="Receptions")
    quote={**contract,"observedAt":stamp(now-timedelta(minutes=12)),"kickoff":stamp(start),"validUntil":stamp(start),"source":"https://example.org/line"}
    pick={**contract,"kind":"selection","id":"analyst_fixture","player":"Fixture Receiver","date":date,"home":"TB","away":"CLE","kickoff":stamp(start),
      "decision":"reviewed-qualified","analyst":"ChatGPT","reviewer":"Fixture Reviewer","reviewedAt":stamp(now-timedelta(minutes=5)),
      "why":"Caught 15 of 19 prior targets.","evidence":{"sample":"Last 4 appearances, 19 targets","source":"https://example.org/usage","observedAt":stamp(now-timedelta(hours=1))},"quote":quote}
    draft=Path(d)/"reviewed.json"
    draft.write_text(json.dumps(pick))
    subprocess.run(["node","scripts/append-nfl-analyst.mjs",str(draft)],cwd=site,check=True)
    assert subprocess.run(["node","scripts/append-nfl-analyst.mjs",str(draft)],cwd=site,capture_output=True).returncode!=0
    assert json.loads((site/"data/nfl-analyst-ledger.json").read_text())==[pick]
    with socket.socket() as sock:
        sock.bind(("127.0.0.1",0))
        port=sock.getsockname()[1]
    base=f"http://127.0.0.1:{port}"
    with tempfile.TemporaryFile(mode="w+") as log:
        server=subprocess.Popen([str(site/"node_modules/.bin/next"),"dev","--hostname","127.0.0.1","--port",str(port)],cwd=site,stdout=log,stderr=log,start_new_session=True,env={**os.environ,"NEXT_TELEMETRY_DISABLED":"1"})
        try:
            for _ in range(90):
                try:
                    with urlopen(base+"/api/nfl-analyst-picks?date="+date,timeout=10) as r:
                        assert json.load(r)["picks"][0]["player"]==pick["player"]
                    break
                except OSError:
                    if server.poll() is not None: raise
                    time.sleep(1)
            with sync_playwright() as pw:
                b=pw.chromium.launch(executable_path="/tmp/chromium",args=["--no-sandbox"])
                page=b.new_page(viewport={"width":375,"height":812},is_mobile=True)
                def offline(route):
                    url=urlsplit(route.request.url)
                    if url.hostname!="127.0.0.1": return route.abort()
                    if url.path=="/api/nfl-player-props": return route.fulfill(json={"ok":True,"props":[]})
                    if url.path.startswith("/api/") and url.path!="/api/nfl-analyst-picks": return route.fulfill(status=503,json={"ok":False})
                    return route.continue_()
                page.route("**/*",offline)
                page.goto(base+"/?sport=NFL&tab=Player+Props&date="+date,wait_until="domcontentloaded")
                page.get_by_role("heading",name="NFL Player Props",exact=True).wait_for()
                nav=page.get_by_role("navigation",name="Main navigation")
                nav.get_by_role("button",name="Projections",exact=True).click()
                more=nav.get_by_role("button",name="More",exact=True)
                more.focus()
                more.press("Enter")
                page.locator("#ez-more-menu").wait_for()
                more.press("Escape")
                assert more.evaluate("(b)=>document.activeElement===b")
                more.click()
                link=page.get_by_role("button",name="Player Props",exact=True)
                link.wait_for()
                assert link.count()==1
                link.click()
                section=page.get_by_role("region",name="Analyst Picks",exact=True)
                section.get_by_text("Fixture Receiver").wait_for()
                for label in ["Over 3.5 · Receptions","Pregame","Why it fits","Caught 15 of 19 prior targets.","Line reference","Scouting reference"]:
                    section.get_by_text(label,exact=True).wait_for()
                assert "Model" not in section.inner_text() and "Ryan" not in section.inner_text()
                assert section.locator("article").evaluate("(e)=>e.scrollWidth<=e.clientWidth && e.getBoundingClientRect().right<=innerWidth")
                assert section.get_by_text("FR",exact=True).is_visible()
                section.get_by_text("Inside the matchup",exact=True).click()
                section.get_by_text("Last 4 appearances, 19 targets").wait_for()
                page.set_viewport_size({"width":320,"height":760})
                assert section.locator("article").evaluate("(e)=>e.scrollWidth<=e.clientWidth && e.getBoundingClientRect().right<=innerWidth")
                page.set_viewport_size({"width":375,"height":812})
                if os.environ.get("ANALYST_RENDER_PATH"):
                    section.screenshot(path=os.environ["ANALYST_RENDER_PATH"])
                page.get_by_role("button",name="All Props",exact=True).click()
                page.get_by_role("heading",name="Model props",exact=True).wait_for()
                page.get_by_text("No NFL player props are saved for "+date+" yet.",exact=True).wait_for()
                page.get_by_role("button",name="Analyst Picks",exact=True).click()
                page.get_by_label("Game date").fill(other)
                section.get_by_text("No reviewed analyst picks for this date.").wait_for()
                assert not section.get_by_text("Fixture Receiver").count()
                page.route("**/api/nfl-analyst-picks?*",lambda r:r.fulfill(json={"ok":True,"date":other,"picks":[]}))
                page.get_by_label("Game date").fill(date)
                section.get_by_role("alert").wait_for()
                desk=b.new_page(viewport={"width":1366,"height":900})
                desk.route("**/*",offline)
                desk.goto(base+"/?sport=NFL&tab=Player+Props&date="+date,wait_until="domcontentloaded")
                desk.get_by_role("region",name="Analyst Picks").get_by_text("Fixture Receiver").wait_for()
                assert desk.locator("body").evaluate("(el)=>el.scrollWidth<=innerWidth")
                b.close()
                print("PASS: real analyst GET, reviewed no-price card, grade separation, empty date, mismatched response, 375px card layout")
        except Exception:
            log.seek(0)
            print(log.read()[-1500:])
            raise
        finally:
            if server.poll() is None:
                os.killpg(server.pid,signal.SIGTERM)
                server.wait(timeout=20)
