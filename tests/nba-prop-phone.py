"""Exercise the actual Next NBA props route and cards, with an extra future Work pin in a temporary site."""
from datetime import datetime,timedelta,timezone
from pathlib import Path
from tempfile import TemporaryDirectory
from urllib.request import urlopen
from zoneinfo import ZoneInfo
from playwright.sync_api import sync_playwright
import json,os,shutil,socket,subprocess,time,signal

root=Path(__file__).resolve().parents[1]
with TemporaryDirectory() as tmp:
    site=Path(tmp)/"site"
    shutil.copytree(root,site,ignore=shutil.ignore_patterns(".git","node_modules",".next","*.tsbuildinfo"))
    (site/"node_modules").symlink_to((root/"node_modules").resolve())
    def fixture(name):
        return json.loads((site/"tests/fixtures/nba-props"/(name+".json")).read_text())

    now=datetime.now(timezone.utc)
    tip=now+timedelta(days=2)
    day=tip.astimezone(ZoneInfo("America/New_York")).date().isoformat()
    empty=(tip+timedelta(days=1)).astimezone(ZoneInfo("America/New_York")).date().isoformat()
    stamp=lambda dt:dt.isoformat()
    f={**fixture("finding"),"date":day,"tip":stamp(tip),"reviewedAt":stamp(now-timedelta(hours=1))}
    for block in ("defense","usage"): f[block]["observedAt"]=stamp(now-timedelta(hours=2))
    q={**fixture("quote"),"status":"reported-main","observedAt":stamp(now-timedelta(minutes=20)),
       "threshold":7.5,"thesis":"Under"}
    q.pop("capturedAt")
    scouting={**f,"rank":2,"playerId":"9999998","player":"Scouting Only Guard","why":"Over lean. Projects for 8 assists."}
    scout_quote={**q,"playerId":scouting["playerId"],"receipt":"not-signed","thesis":"Over"}
    # Even an alternate book using the same receipt text cannot replace the pinned quote.
    alternate={**q,"book":"Alternate Book","observedAt":stamp(now-timedelta(minutes=10)),"threshold":8.5}
    early_tip=tip+timedelta(days=1)
    only_scout={**scouting,"date":empty,"eventId":"0022600998","tip":stamp(early_tip)}
    only_quote={**scout_quote,"eventId":only_scout["eventId"]}
    ledger=site/"data/nba-prop-editorial.json"
    ledger.write_text(json.dumps([*json.loads(ledger.read_text()),f,scouting,only_scout,q,alternate,scout_quote,only_quote]))
    pins=site/"lib/nbaWorkSelections.ts"
    pin="|".join([day,f["eventId"],f["playerId"],f["market"],q["receipt"]])
    pins.write_text(pins.read_text().replace("const selected = new Set([",f"const selected = new Set([\n  {json.dumps(pin)},",1))

    with socket.socket() as sock:
        sock.bind(("127.0.0.1",0))
        port=sock.getsockname()[1]
    base=f"http://127.0.0.1:{port}"
    server=subprocess.Popen([str(site/"node_modules/.bin/next"),"dev","--hostname","127.0.0.1","--port",str(port)],cwd=site,start_new_session=True,stdout=subprocess.DEVNULL)
    def api(date):
        with urlopen(base+"/api/nba-analyst-picks?date="+date,timeout=12) as r:
            return json.load(r)
    try:
        for _ in range(100):
            try:
                future=api(day)
                break
            except OSError: time.sleep(.3)
        else: raise RuntimeError("NBA props API never became ready")
        assert [r["player"] for r in future["rows"]]==["Fixture Guard"]
        assert [(q["book"],q["threshold"]) for q in future["observations"]]==[("Fixture Book",7.5)]
        assert api(empty)==dict(ok=True,date=empty,rows=[],observations=[])

        real_date="2026-12-13"
        real=api(real_date)
        expected={"Jayson Tatum","Scottie Barnes","Pascal Siakam","Jabari Smith Jr.","Darius Garland","Darius Acuff Jr."}
        assert {r["player"] for r in real["rows"]}==expected and len(real["rows"])==len(expected)
        assert len(real["observations"])==len(expected)
        assert {q["playerId"] for q in real["observations"]}=={r["playerId"] for r in real["rows"]}
        with urlopen(base+"/api/editorial-prop-records?sport=NBA&date="+real_date,timeout=12) as r:
            records=json.load(r)
        assert {"Julius Randle","Shai Gilgeous-Alexander","Daniss Jenkins","Zion Williamson"}<={r["player"] for r in records["rows"]}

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
                page.goto(base+"/?sport=NBA&tab=Player+Props&date="+real_date,wait_until="domcontentloaded")
                page.get_by_role("heading",name="NBA Player Props",exact=True).wait_for()
                work=page.get_by_role("region",name="Work Picks",exact=True)
                cards=work.locator("article")
                cards.last.wait_for()
                assert cards.count()==len(expected)
                for person, line in [("Jayson Tatum","Over 7.5"),("Darius Acuff Jr.","Under 7.5")]:
                    card=cards.filter(has_text=person)
                    assert card.locator(".quote strong").inner_text()==line
                    card.locator(".quote").get_by_text("Work Pick",exact=True).wait_for()
                    assert card.evaluate("(e)=>e.scrollWidth<=e.clientWidth && e.getBoundingClientRect().right<=innerWidth")
                assert not work.get_by_text("Scouting Over lean",exact=True).count()
                page.get_by_label("Game date").fill(day)
                card=cards.filter(has_text="Fixture Guard")
                card.wait_for()
                assert cards.count()==1 and card.locator(".quote strong").inner_text()=="Under 7.5"
                card.locator(".quote").get_by_text("Fixture Book",exact=True).wait_for()
                assert not work.get_by_text("Scouting Only Guard",exact=True).count()
                page.get_by_label("Game date").fill(empty)
                page.get_by_text("No Work picks for this date.",exact=True).wait_for()
                assert not cards.count()
                page.close()
            b.close()
            print("PASS: six signed Dec. 13 rows only, exact pinned lines, prospective Work pick, preserved Records and empty unsigned date at 320/375/1366px")
    finally:
        os.killpg(server.pid,signal.SIGTERM)
        server.wait(timeout=20)
