"""Offline browser regression for current NCAAM pending tier shortlist, using
the production Richmond receipt. Modified variants are test-only controls."""
import copy, json, os, subprocess, time
from pathlib import Path
from urllib.parse import urlsplit
from urllib.request import urlopen
from playwright.sync_api import sync_playwright

root=Path(__file__).resolve().parents[1]
origin="http://127.0.0.1:3298"
base=json.loads((root/"tests/fixtures/ncaam-confidence-pending-richmond.json").read_text())
now=base["observedAt"]
fixture=base["fixture"]
receipt=base["receipt"]
# The server-owned tier is derived by the unchanged production rank function.
def rank(v,f,kind="rankPending"):
    script=f"""import {{{kind}}} from './lib/ncaamConfidenceRank.mjs';
let x=JSON.parse(await new Promise(r=>{{let s='';process.stdin.on('data',c=>s+=c);process.stdin.on('end',()=>r(s))}}));
console.log(JSON.stringify({kind}(x.v,x.f,Date.parse(x.now))))"""
    return json.loads(subprocess.check_output(["node","--input-type=module","-e",script],input=json.dumps({"v":v,"f":f,"now":now}).encode(),cwd=root))
receipt["pendingConfidenceTier"]=rank(receipt,fixture)
assert receipt["pendingConfidenceTier"]["tier"]=="Silver"
items={"games":[fixture],"primarySpreads":[receipt],"forecasts":[],"splits":[],"totalGrades":[],"sport":"NCAAM","date":fixture["Date"],"availableDates":[fixture["Date"]],"source":"test fixture","stale":False,"refreshPolicy":"","finalWindow":"","totalsProgressiveActive":True}
board={"ok":True,"today":fixture["Date"],"lastUpdated":now,"tiles":{"last7Days":{},"overallGreen":{},"pendingGreen":0,"bestPlaysToday":0},"bestPlays":[],"slateToday":[],"ncaamMarket":items}
server=subprocess.Popen([str(root/"node_modules/.bin/next"),"dev","-H","127.0.0.1","-p","3298"],cwd=root,env={**os.environ,"NEXT_TELEMETRY_DISABLED":"1"},stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL)
try:
    for _ in range(200):
        if server.poll() is not None: raise RuntimeError("Next exited")
        try:
            with urlopen(origin,timeout=2):break
        except OSError:time.sleep(.2)
    with sync_playwright() as pw:
        browser=pw.chromium.launch(executable_path=os.environ.get("CHROMIUM_BIN","/usr/bin/chromium"),args=["--no-sandbox","--disable-dev-shm-usage"])
        def open_page(tab, payload, stamp=now, width=390, sport="NCAAM"):
            page=browser.new_page(viewport={"width":width,"height":870})
            page.set_default_timeout(30000)
            def intercept(route):
                url=urlsplit(route.request.url)
                if url.hostname!="127.0.0.1":return route.abort()
                if url.path in ["/api/sport-public-data","/api/ncaam-public-data","/api/nba-public-data"]:return route.fulfill(json=payload)
                if url.path=="/api/team-logos":return route.fulfill(json={"logos":{},"abbreviations":{}})
                if url.path.startswith("/api/"):return route.fulfill(status=503,json={"ok":False})
                return route.continue_()
            page.route("**/*",intercept)
            page.clock.set_fixed_time(stamp)
            page.goto(origin+f"/?sport={sport}&tab={tab}")
            return page
        p=open_page("Full+Slate",board)
        projection=p.locator('article[data-game-id="401927338"] [aria-label="Spread projection"]')
        projection.wait_for()
        assert projection.get_by_text("Pending",exact=True).count()==1
        assert projection.locator('.confidenceTierBadge').inner_text()=="🥈 Silver"
        p.close()
        p=open_page("Graded+Plays",board)
        grades=p.get_by_role("region",name="NCAAM Graded Plays")
        grades.wait_for()
        cards=grades.locator('article[data-game-id="401927338"]')
        assert cards.count()==1,"Qualified Richmond preview missing from Graded Plays"
        assert cards.locator('.confidenceTierBadge').inner_text()=="🥈 Silver"
        assert cards.get_by_text("Pending",exact=True).count()==1
        assert cards.locator('.confidenceTierBadge').get_attribute("data-provisional")=="true"
        assert cards.get_by_text("Richmond Spiders +8.5",exact=True).count()==1
        assert grades.get_by_text("Graded Play",exact=True).count()==0
        assert grades.locator('[aria-label="Total grade"]').count()==0
        p.close()
        for case in ["retained","nonqualifying","tip","invalid_identity","duplicate","locked","sorting","legacy","stale_rank","started","nba"]:
            payload=copy.deepcopy(board)
            m=payload["ncaamMarket"]; v=m["primarySpreads"][0]; f=m["games"][0]
            stamp=now; sport="NCAAM"; expected=1
            if case=="retained":
                m["pendingRefreshFailed"]=True
                v["expiresAt"]=int(subprocess.check_output(["node","-p",f"Date.parse('{now}')-1"]).decode())
                v["lastSavedPreview"]=False
            elif case=="nonqualifying":
                v["evaluation"]["score"]["classification"]="Watch"
                v["pendingConfidenceTier"]=None
                expected=0
            elif case=="tip":
                stamp=v["tipoff"];expected=0
            elif case=="invalid_identity":
                v["evaluation"]["awayId"]="wrong";expected=0
            elif case=="duplicate":
                m["primarySpreads"].append(copy.deepcopy(v)); expected=0
            elif case=="locked":
                lock=copy.deepcopy(v);lock.update(state="Locked",grade="Primary",sealedAt="2026-12-30T23:40:00Z")
                lock["evaluation"].update(quoteAt="2026-12-30T23:35:00Z",lockedAt="2026-12-30T23:35:00Z")
                lock.pop("pendingConfidenceTier")
                lock["confidenceTier"]=rank(lock,f,"rankLocked")
                assert lock["confidenceTier"]["tier"]=="Silver"
                m["primarySpreads"].append(lock);stamp="2026-12-30T23:41:00Z"
            elif case=="sorting":
                # Synthetic second game: a later tip and stronger test rank.
                q=copy.deepcopy(v);g=copy.deepcopy(f)
                q["gameId"]=q["evaluation"]["gameId"]=g["Game ID"]="401999999"
                q["tipoff"]=q["evaluation"]["tipoff"]=g["Game Time"]="2026-12-31T01:00Z"
                q["evaluation"]["score"].update(marketHome=.43,letter="A")
                q["pendingConfidenceTier"]=rank(q,g)
                assert q["pendingConfidenceTier"]["tier"]=="Diamond"
                m["games"].append(g);m["primarySpreads"].append(q);expected=2
            elif case=="legacy":
                v["policy"]="ncaam-primary-spread-v1";expected=0
            elif case=="stale_rank":
                v["evaluation"]["score"]["marketHome"]=.45;expected=0
            elif case=="started":
                f["Status"]="STATUS_IN_PROGRESS";expected=0
            else:
                sport="NBA";m["sport"]="NBA";payload["nbaMarket"]=m;expected=0
            p=open_page("Graded+Plays",payload,stamp,sport=sport)
            grades=p.get_by_role("region",name=sport+" Graded Plays");grades.wait_for()
            cards=grades.locator("article[data-game-id]")
            assert cards.count()==expected,(case,cards.count(),grades.inner_text())
            if case=="retained":
                assert cards.get_by_text("Pending",exact=True).count()==1
                assert "Last saved" in cards.inner_text()
            if case=="locked":
                assert cards.get_by_text("Graded Play",exact=True).count()==1
                assert cards.get_by_text("Pending",exact=True).count()==0
            if case=="sorting":
                assert cards.evaluate_all("els=>els.map(e=>e.dataset.gameId)")==["401927338","401999999"]
                grades.get_by_role("button",name="Sort by tier").click()
                assert cards.evaluate_all("els=>els.map(e=>e.dataset.gameId)")==["401999999","401927338"]
                grades.get_by_role("button",name="Sort by time").click()
                assert cards.evaluate_all("els=>els.map(e=>e.dataset.gameId)")==["401927338","401999999"]
            assert p.evaluate("document.documentElement.scrollWidth<=innerWidth")
            p.close()
            print(case,"passed")
        browser.close()
finally:
    server.terminate()
    try:server.wait(timeout=10)
    except subprocess.TimeoutExpired:server.kill()
