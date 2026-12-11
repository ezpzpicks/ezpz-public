"""Run against a temporary site copy, with synthetic fixtures and no external resources."""
from datetime import datetime,timedelta,timezone
from pathlib import Path
from zoneinfo import ZoneInfo
from http.server import BaseHTTPRequestHandler,ThreadingHTTPServer
from threading import Thread
import base64,json,os,subprocess,tempfile,time,shutil,signal,socket
from urllib.request import urlopen
from urllib.parse import urlsplit
from playwright.sync_api import sync_playwright

root=Path(__file__).resolve().parents[1]
with tempfile.TemporaryDirectory() as d:
    site=Path(d)/"site"
    shutil.copytree(root,site,ignore=shutil.ignore_patterns(".git",".next","node_modules","*.tsbuildinfo"))
    (site/"node_modules").symlink_to((root/"node_modules").resolve())
    for name in ["nfl-practice-replays","nfl-editorial-findings","nfl-analyst-ledger","nfl-prop-observations","nfl-prop-withdrawals","nfl-editorial-line-reviews"]:
        (site/"data"/(name+".json")).write_text("[]")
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
    finding=dict(kind="finding",id="finding_receiver",eventId=contract["eventId"],team="CLE",playerId=pick["playerId"],player=pick["player"],date=date,kickoff=pick["kickoff"],market="Receptions",angle="Short-area catches",grade="A",support="Strong",rank=1,why=pick["why"],sample=pick["evidence"]["sample"],caveat="Target share depends on receiver availability.",source=pick["evidence"]["source"],observedAt=pick["evidence"]["observedAt"],reviewedAt=pick["reviewedAt"],reviewer=pick["reviewer"])
    finding["defense"]={"source":finding["source"],"observedAt":finding["observedAt"],"metrics":[{"label":"WR catch rate allowed","value":"70%","sample":"100 prior WR targets","rank":6,"outOf":32}]}
    finding["usage"]={"source":finding["source"],"observedAt":finding["observedAt"],"metrics":[{"label":"Short-area targets","value":"19","sample":"4 prior games"}]}
    watch={**finding,"id":"finding_watch","playerId":"00-9999002","player":"Second Receiver","team":"TB","rank":2,"grade":"B+","support":"Conditional",
           "caveat":"Fixture watch text awaiting a sourced line."}
    for event in [finding,watch]:
        draft.write_text(json.dumps(event))
        subprocess.run(["node","scripts/append-nfl-analyst.mjs",str(draft)],cwd=site,check=True)
    common={"eventId":contract["eventId"],"kickoff":stamp(start),"observedAt":stamp(now-timedelta(minutes=3)),"source":"https://example.org/source","receipt":"first"}
    weather={**common,"kind":"weather","venue":"Fixture Stadium","roof":"open","issuedAt":stamp(now-timedelta(hours=2)),"validFrom":stamp(start),"validUntil":stamp(start+timedelta(hours=1)),"temperatureF":58,"windMph":9}
    market={**common,"kind":"market","book":"Fixture book","playerId":contract["playerId"],"market":"Receptions","designation":"main","thesis":"Over","threshold":3.5,"status":"verified-main"}
    for observation in [weather,market,{**market,"receipt":"second","threshold":4.5,"observedAt":stamp(now-timedelta(minutes=1))}]:
        draft.write_text(json.dumps(observation))
        subprocess.run(["node","scripts/nfl-prop-observation.mjs","append",str(draft)],cwd=site,check=True)
    schedule={"NO_CIN":"18:00","BAL_HOU":"18:00","NYG_IND":"18:00","TEN_JAX":"18:00","NYJ_MIA":"18:00","ATL_MIN":"18:00","NE_LAC":"21:05","WAS_ARI":"21:25","SEA_SF":"21:25","LV_CLE":"01:20"}
    replay={"mode":"retrospective-practice-replay","date":"2026-11-29","generatedAt":stamp(now),"reviewer":"Fixture reviewer","historyThroughWeek":11,"targetGamesExcluded":True,"games":[]}
    for teams,clock in schedule.items():
        game={"eventId":"2026_12_"+teams,"kickoff":("2026-11-30" if teams=="LV_CLE" else "2026-11-29")+"T"+clock+":00Z","findings":[]}
        if teams=="LV_CLE":
            angle={k:finding[k] for k in ["playerId","player","team","market","angle","grade","support","rank","why","caveat"]}
            for key in ["usage","defense"]:
                angle[key]={"metrics":finding[key]["metrics"],"source":finding["source"],"asOf":"2026-11-25T18:00:00Z","retrievedAt":stamp(now-timedelta(minutes=1))}
            game["findings"]=[angle]
        else: game["passReason"]="Fixture review found insufficient prior usage."
        replay["games"].append(game)
    if os.environ.get("PRACTICE_FIXTURE_PATH"):
        replay=json.loads(Path(os.environ["PRACTICE_FIXTURE_PATH"]).read_text())[0]
    draft.write_text(json.dumps([replay]))
    subprocess.run(["node","scripts/append-nfl-analyst.mjs",str(draft)],cwd=site,check=True)
    calls=[]
    class Roster(BaseHTTPRequestHandler):
        def do_GET(self):
            calls.append(self.path)
            team=self.path.split("/")[-2]
            athletes=[{"fullName":"Fixture Receiver","id":"123"}] if team=="cle" else [{"fullName":"Second Receiver","id":"124"},{"fullName":"Second Receiver","id":"125"}]
            self.send_response(200)
            self.end_headers()
            self.wfile.write(json.dumps({"team":{"abbreviation":team},"athletes":[{"items":athletes}]}).encode())
    roster=ThreadingHTTPServer(("127.0.0.1",0),Roster)
    Thread(target=roster.serve_forever,daemon=True).start()
    module=site/"lib/footballPublicDataLegacy.ts"
    module.write_text(module.read_text().replace("https://site.api.espn.com/apis/site/v2/sports/football/nfl/teams/",f"http://127.0.0.1:{roster.server_port}/teams/"))
    with socket.socket() as sock:
        sock.bind(("127.0.0.1",0))
        port=sock.getsockname()[1]
    base=f"http://127.0.0.1:{port}"
    with tempfile.TemporaryFile(mode="w+") as log:
        server=subprocess.Popen([str(site/"node_modules/.bin/next"),"dev","--hostname","127.0.0.1","--port",str(port)],cwd=site,stdout=log,stderr=log,start_new_session=True,env={**os.environ,"NEXT_TELEMETRY_DISABLED":"1"})
        try:
            for _ in range(90):
                try:
                    with urlopen(base+"/api/nfl-analyst-picks?date="+other,timeout=10) as r:
                        assert json.load(r)["rows"]==[] and not calls
                    break
                except OSError:
                    if server.poll() is not None: raise
                    time.sleep(1)
            with sync_playwright() as pw:
                b=pw.chromium.launch(executable_path=os.environ.get("CHROMIUM_PATH") or shutil.which("chromium"),args=["--no-sandbox"])
                page=b.new_page(viewport={"width":375,"height":812},is_mobile=True)
                requests=[]
                def offline(route):
                    url=urlsplit(route.request.url)
                    requests.append(url.path)
                    if url.hostname=="a.espncdn.com":
                        return route.fulfill(content_type="image/png",body=base64.b64decode("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Y9Zl1sAAAAASUVORK5CYII="))
                    if url.hostname!="127.0.0.1": return route.abort()
                    if url.path=="/api/team-logos": return route.fulfill(json={"logos":{"cle":"/ezpz_logo.png","tb":"/ezpz_logo.png"}})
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
                requests.clear()
                link.click()
                section=page.get_by_role("region",name="Matchup shortlist",exact=True)
                section.get_by_text("Fixture Receiver",exact=True).wait_for()
                assert section.locator("article").count()==1
                assert not section.get_by_text("Second Receiver",exact=True).count()
                with urlopen(base+"/api/nfl-analyst-picks?date="+date,timeout=10) as r:
                    body=json.load(r)
                    assert len(body["rows"])==1 and watch["caveat"] not in json.dumps(body)
                    assert calls==["/teams/cle/roster"]
                assert not page.get_by_role("button",name="All Props").count()
                first=section.locator("article").first
                first.get_by_text("Analyst Pick · Over 3.5 Receptions").wait_for()
                assert first.locator(".quote strong").inner_text()=="4.5"
                assert first.locator(".scouting-side").count()==0
                first.get_by_text("Short-area catches").wait_for()
                first.get_by_label("Matchup grade A",exact=True).wait_for()
                first.locator("img[alt='']").wait_for()
                assert first.locator("img[alt='']").get_attribute("src").endswith("/123.png")
                first.locator("img[alt='']").dispatch_event("error")
                first.locator("img[alt='CLE logo']").wait_for()
                assert not first.get_by_text("FR",exact=True).count()
                assert section.get_by_text("Kickoff weather").count()==0
                first.get_by_text("↑ with Over").first.wait_for()
                first.get_by_text("Line details",exact=False).first.focus()
                page.keyboard.press("Enter")
                first.get_by_text("Movement shows market agreement",exact=False).wait_for()
                restored={**common,"kind":"market","book":"Fixture book","playerId":watch["playerId"],"market":watch["market"],
                          "designation":"main","threshold":0,"status":"reported-main","receipt":"reported-zero"}
                # Check caching separately after replacing the fixture, which recompiles the route.
                calls.clear()
                draft.write_text(json.dumps(restored))
                subprocess.run(["node","scripts/nfl-prop-observation.mjs","append",str(draft)],cwd=site,check=True)
                for _ in range(60):
                    with urlopen(base+"/api/nfl-analyst-picks?date="+date,timeout=10) as r:
                        if len(json.load(r)["rows"])==2: break
                    time.sleep(.25)
                else: raise RuntimeError("NFL sourced line never restored the finding")
                page.evaluate("window.dispatchEvent(new Event('refresh-nfl-scouting'))")
                second=section.locator("article").filter(has_text="Second Receiver")
                second.get_by_text("0",exact=True).wait_for()
                second.get_by_text("Reported",exact=True).wait_for()
                second.locator(".quote").get_by_text("No side selected",exact=True).wait_for()
                assert second.locator("img[alt='']").count()==0
                second.locator("img[alt='TB logo']").wait_for()
                first.get_by_text("Why it fits").click()
                first.get_by_role("heading",name="What TB allows").wait_for()
                first.get_by_role("heading",name="Fixture Receiver usage").wait_for()
                first.get_by_text("Last 4 appearances, 19 targets").wait_for()
                first.get_by_text("Target share depends on receiver availability.",exact=False).wait_for()
                page.set_viewport_size({"width":320,"height":760})
                assert first.evaluate("(e)=>e.scrollWidth<=e.clientWidth && e.getBoundingClientRect().right<=innerWidth"), first.evaluate("(e)=>[e.scrollWidth,e.clientWidth,e.getBoundingClientRect().right,innerWidth,document.documentElement.clientWidth,document.body.scrollWidth]")
                page.set_viewport_size({"width":375,"height":812})
                if os.environ.get("ANALYST_RENDER_PATH"):
                    section.screenshot(path=os.environ["ANALYST_RENDER_PATH"])
                page.get_by_label("Game date").fill(other)
                section.get_by_text("No player props with a sourced line for this date.").wait_for()
                assert not section.get_by_text("Fixture Receiver",exact=True).count()
                page.get_by_label("Game date").fill("2026-11-29")
                archive=page.get_by_role("region",name="Retrospective practice replay")
                archive.get_by_text("Practice angle",exact=True).first.wait_for()
                assert archive.locator("article").count()==sum(len(g["findings"]) for g in replay["games"])
                assert archive.locator(":scope > section").count()==10
                for g in replay["games"]:
                    for f in g["findings"]:
                        archive.get_by_text(f["player"],exact=True).first.wait_for()
                expected_pass=sum(not g["findings"] for g in replay["games"])
                assert archive.locator("p").filter(has_text="Reviewed · ").count()==expected_pass
                assert archive.get_by_text("Analyst Pick",exact=False).count()==0
                archive.get_by_text("Why it fits",exact=True).first.click()
                archive.locator("dl").first.wait_for()
                page.route("**/api/nfl-analyst-picks?*",lambda r:r.fulfill(json={"ok":True,"date":other,"picks":[]}))
                page.get_by_label("Game date").fill(date)
                section.get_by_role("alert").wait_for()
                desk=b.new_page(viewport={"width":1366,"height":900})
                desk.route("**/*",offline)
                desk.goto(base+"/?sport=NFL&tab=Player+Props&date="+date,wait_until="domcontentloaded")
                desk.get_by_role("region",name="Matchup shortlist").get_by_text("Fixture Receiver",exact=True).wait_for()
                desk.locator("article").filter(has_text="Second Receiver").get_by_text("Reported",exact=True).wait_for()
                desk.locator("article").filter(has_text="Second Receiver").locator(".quote").get_by_text("No side selected",exact=True).wait_for()
                assert desk.locator("body").evaluate("(el)=>el.scrollWidth<=innerWidth")
                assert len(calls)==len(set(calls)) and "/teams/cle/roster" in calls and "/teams/tb/roster" in calls,calls
                assert not set(requests).intersection({"/api/nfl-player-props","/api/sport-public-data","/api/nba-public-data"}),requests
                only=page.request.get(base+"/api/nfl-analyst-picks?date="+date).json()
                official=next(row for row in only["rows"] if row.get("pick"))
                official.pop("finding",None)
                only["rows"]=[official]
                desk.route("**/api/nfl-analyst-picks?*",lambda r:r.fulfill(json=only))
                desk.reload(wait_until="domcontentloaded")
                fallback=desk.locator("article").filter(has_text="Fixture Receiver")
                fallback.get_by_text("Why it fits",exact=True).press("Enter")
                fallback.get_by_text(pick["why"],exact=True).wait_for()
                assert fallback.locator("dl").count()==0
                fallback.get_by_text("Sources and review",exact=True).press("Enter")
                fallback.get_by_role("link",name="Selection evidence").wait_for()
                # Exercise the actual published scouting text and quote history in a disposable browser.
                findings=json.loads((root/"data/nfl-editorial-findings.json").read_text())
                monday=[f for f in findings if f["date"]=="2026-11-30"]
                observations=json.loads((root/"data/nfl-prop-observations.json").read_text())
                rows=[{**{k:f[k] for k in ["eventId","kickoff","player","playerId","team"]},"finding":f} for f in monday]
                assert {f["player"] for f in monday}=={"Bucky Irving","Darren Waller"}
                live={"ok":True,"date":"2026-11-30","rows":rows,"observations":observations}
                page.route("**/api/nfl-analyst-picks?date=2026-11-30",lambda r:r.fulfill(json=live))
                for width in [320,375,1366]:
                    page.set_viewport_size({"width":width,"height":812})
                    page.goto(base+"/?sport=NFL&tab=Player+Props&date=2026-11-30",wait_until="domcontentloaded")
                    page.get_by_role("heading",name="NFL Player Props",exact=True).wait_for()
                    if width<400:
                        nav.get_by_role("button",name="Projections",exact=True).click()
                        more.click()
                        link.click()
                    for f in monday:
                        card=section.locator("article").filter(has=page.get_by_text(f["player"],exact=True))
                        toggle=card.locator("summary").filter(has_text="Why it fits")
                        toggle.press("Enter")
                        card.get_by_text(f["why"],exact=True).wait_for()
                        card.get_by_text(f["caveat"],exact=True).wait_for()
                        for block in [f["defense"],f["usage"]]:
                            for metric in block["metrics"]:
                                card.get_by_text(metric["sample"],exact=True).first.wait_for()
                        assert not card.get_by_text("Scouting reference",exact=True).is_visible()
                        card.locator("summary").filter(has_text="Sources and review").press("Space")
                        assert card.get_by_role("link",name="Scouting reference").get_attribute("href")==f["source"]
                        assert card.evaluate("(e)=>e.scrollWidth<=e.clientWidth && e.getBoundingClientRect().right<=innerWidth")
                        assert page.evaluate("document.documentElement.scrollWidth<=innerWidth")
                        assert card.locator("summary").filter(has_text="Line details").evaluate("(s)=>!s.parentElement.open")
                        if os.environ.get("EVIDENCE_SCREEN_DIR"):
                            card.screenshot(path=str(Path(os.environ["EVIDENCE_SCREEN_DIR"])/f"{width}-{f['playerId']}.png"))
                b.close()
                print("PASS: real analyst GET, private unlined findings, reported zero restoration, reviewed no-price pick, empty date, mobile and desktop, archive, and portrait fallback")
        except Exception:
            log.seek(0)
            print(log.read()[-1500:])
            raise
        finally:
            if server.poll() is None:
                os.killpg(server.pid,signal.SIGTERM)
                server.wait(timeout=20)
