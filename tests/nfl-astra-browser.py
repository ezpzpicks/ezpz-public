"""Offline Chromium test of the built app. All data requests are intercepted."""
import argparse
import json
import os
from pathlib import Path
import subprocess
import time
from urllib.parse import urlsplit
from urllib.request import urlopen
from playwright.sync_api import sync_playwright

parser=argparse.ArgumentParser()
parser.add_argument("fixture",type=Path)
parser.add_argument("--chromium")
parser.add_argument("--screens",type=Path)
args=parser.parse_args()
data=json.loads(args.fixture.read_bytes())
root=Path(__file__).resolve().parents[1]
origin="http://127.0.0.1:3317"
env={"PATH":os.environ["PATH"],"HOME":os.environ["HOME"],"NEXT_TELEMETRY_DISABLED":"1"}
server=subprocess.Popen([str(root/"node_modules/.bin/next"),"start","-H","127.0.0.1","-p","3317"],
                         cwd=root,env=env,stdout=subprocess.DEVNULL)
try:
    for _ in range(100):
        if server.poll() is not None: raise RuntimeError("Next exited")
        try:
            with urlopen(origin,timeout=1): break
        except OSError:
            time.sleep(.2)
    with sync_playwright() as pw:
        browser=pw.chromium.launch(executable_path=args.chromium,args=["--no-sandbox","--disable-dev-shm-usage"])
        for width in (390,1280):
            page=browser.new_page(viewport={"width":width,"height":930},is_mobile=width<760,has_touch=width<760)
            page.set_default_timeout(6500)
            errors=[]
            page.on("pageerror",lambda e:errors.append(str(e)))
            summary=dict(label="",record="0-0-0",totalBets=0,winPct=0,unitsWon=0,roiPct=0,wins=0,losses=0,pushes=0)
            board=dict(tiles={k:summary for k in ["handpickedLast7","last7Days","overallGreen","handpickedOverall","pendingGreen"]},ok=True,sport="NFL",today=data["date"],slateToday=data["rows"],bestPlays=[],betTrackerRows=[],
                       trendPlays=[],aiPicks=[],aiPickRecordRows=[],trendRecordRows=[],draftKings={"splits":[],"displayMode":"LIVE"},
                       publicBoard={"sourceStale":False,"stale":False})
            response=dict(date=data["date"],policy=data["policy"],enabled=True,decisions=data["decisions"],pendingAdjustedGrades=[])
            def offline(route):
                url=urlsplit(route.request.url)
                if url.hostname!="127.0.0.1":return route.abort()
                if url.path=="/api/sport-public-data":return route.fulfill(json=board)
                if url.path=="/api/slate-history":
                    return route.fulfill(json={"ok":True,"sport":"NFL","availableDates":[data["date"]]})
                if url.path=="/api/nfl-graded-plays":
                    assert url.query=="date="+data["date"]
                    return route.fulfill(json=response)
                if url.path.startswith("/api/"):return route.fulfill(json={"ok":True,"plays":[],"props":[],"rows":[]})
                return route.continue_()
            page.route("**/*",offline)
            page.clock.install()
            page.clock.set_fixed_time("2026-12-13T17:47:00Z")
            page.goto(origin+"/?sport=NFL&tab=Full+Slate",wait_until="domcontentloaded")
            cards=page.locator(".nflAstra")
            try:
                cards.first.get_by_text("Graded Play",exact=True).first.wait_for()
                assert cards.count()==4
                for i,n in enumerate((2,0,1,1)):
                    card=cards.nth(i)
                    bg,border,fits=card.evaluate("e=>[getComputedStyle(e).backgroundImage,getComputedStyle(e).borderTopColor,e.scrollWidth<=e.clientWidth]")
                    assert fits and ("linear-gradient" in bg)==bool(n) and (border=="rgb(67, 157, 246)")==bool(n)
                    assert card.get_by_text("Graded Play",exact=True).count()==n
                    text=card.inner_text()
                    assert "Primary" not in text and text.count("pt edge")==2 and not any(w in text for w in ("Odds","-110","Grade A","Grade B","88.0","99.0"))
                    for p in data["decisions"][i]["projections"]:
                        line=("+" if p["market"]=="Spread" and p["line"]>0 else "")+str(p["line"])
                        assert f"Cover Probability: {100*p['probability']:.1f}%" in text
                        assert p["side"]+" "+line in text and f"{abs(p['edge']):.2f} pt edge" in text
                assert page.evaluate("document.documentElement.scrollWidth<=innerWidth")
                if args.screens:
                    page.screenshot(path=args.screens/f"ui{width}.png")
                details=cards.first.locator("summary")
                details.focus()
                page.keyboard.press("Enter")
                assert "if decided" in cards.first.inner_text()
                page.get_by_role("button",name="Graded Plays",exact=True).first.click()
                grades=page.get_by_role("region",name="NFL Graded Plays")
                grades.get_by_text("Graded Play · ATL +3.5",exact=True).wait_for()
                assert grades.get_by_text("Graded Play ·",exact=False).count()==4
                assert "Primary" not in grades.inner_text()
                # Verify a conflicting ordered identity cannot borrow another badge.
                response["decisions"]=[{**data["decisions"][0],"home":"NYG"}]
                page.goto(origin+"/?sport=NFL&tab=Full+Slate",wait_until="domcontentloaded")
                cards.first.get_by_text("No verified pregame projection").wait_for()
                assert not cards.get_by_text("Graded Play",exact=True).count()
                # A stale or tampered badge must not survive a reload.
                response["decisions"]=[{**data["decisions"][0],"hash":"0"*64}]
                page.reload(wait_until="domcontentloaded")
                cards.first.get_by_text("No verified pregame projection").wait_for()
                assert not cards.get_by_text("Graded Play",exact=True).count()
                response["decisions"]=[]
                page.clock.set_fixed_time("2026-12-13T17:43:00Z")
                response["pendingAdjustedGrades"]=[{**data["decisions"][0],"expiresAt":1797183900000}]
                page.reload(wait_until="domcontentloaded")
                cards.first.locator(".nflAstraMeta").get_by_text("Pending",exact=True).wait_for()
                assert cards.first.locator(".nflAstraLabel").get_by_text("Pending",exact=True).count()==2
                assert cards.first.get_attribute("data-primary")=="true"
                page.clock.set_fixed_time("2026-12-13T17:45:00Z")
                page.reload(wait_until="domcontentloaded")
                cards.first.get_by_text("No verified pregame projection").wait_for()
                assert not cards.get_by_text("Graded Play",exact=True).count()
                assert not errors,errors
                print("Passed",width,"px projection, edge, grade, overflow, details and conflict checks")
            except Exception:
                print(page.locator("body").inner_text()[:1250],errors[:2])
                raise
            finally:
                page.close()
        browser.close()
finally:
    server.terminate()
    server.wait(timeout=15)
