"""Read-only production UI smoke using an intercepted saved NCAAM slate and records response.
Generate the two fixtures with confidence rank from matching pregame receipts; this
test never accesses a production writer or depends on today having qualifying plays."""
import argparse
import json
import os
from pathlib import Path
import subprocess
import time
from urllib.parse import urlsplit
from urllib.request import urlopen
from playwright.sync_api import sync_playwright

parser=argparse.ArgumentParser(description=__doc__)
parser.add_argument("board",type=Path)
parser.add_argument("records",type=Path)
parser.add_argument("--chromium")
parser.add_argument("--port",type=int,default=3299)
args=parser.parse_args()
root=Path(__file__).resolve().parents[1]
origin=f"http://127.0.0.1:{args.port}"
board=json.loads(args.board.read_bytes())
records=json.loads(args.records.read_bytes())
market=board["ncaamMarket"]
ranked=[v for v in market["primarySpreads"]+market["totalGrades"] if v.get("confidenceTier")]
expect=sorted(ranked,key=lambda v:(-v["confidenceTier"]["pointScore"],v["gameId"],v["confidenceTier"]["market"]))
expected_ids=[v["gameId"] for v in expect]
expected_tiers=[v["confidenceTier"]["tier"] for v in expect]
assert len(ranked)>1 and len(set(expected_tiers))>1
env={**os.environ,"NEXT_TELEMETRY_DISABLED":"1"}
server=subprocess.Popen([str(root/"node_modules/.bin/next"),"start","-H","127.0.0.1","-p",str(args.port)],
    cwd=root,env=env,stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL)
try:
    for _ in range(130):
        try:
            with urlopen(origin,timeout=1):break
        except OSError:
            assert server.poll() is None
            time.sleep(.2)
    with sync_playwright() as pw:
        browser=pw.chromium.launch(executable_path=args.chromium,args=["--no-sandbox","--disable-dev-shm-usage"])
        for width in (320,390,412,1280):
            errors=[]
            page=browser.new_page(viewport={"width":width,"height":870})
            page.on("pageerror",lambda e:errors.append(str(e)))
            def intercept(route):
                url=urlsplit(route.request.url)
                if url.hostname!="127.0.0.1":return route.abort()
                if url.path in ("/api/sport-public-data","/api/ncaam-public-data"):return route.fulfill(json=board)
                if url.path=="/api/current-graded-records":return route.fulfill(json=records)
                if url.path=="/api/team-logos":return route.fulfill(json={"logos":{},"abbreviations":{}})
                if url.path.startswith("/api/"):return route.fulfill(status=503,json={"ok":False})
                return route.continue_()
            page.route("**/*",intercept)
            page.clock.set_fixed_time("2026-12-30T12:00:00Z")
            page.goto(origin+"/?sport=NCAAM&tab=Graded+Plays")
            grades=page.get_by_role("region",name="NCAAM Graded Plays")
            grades.wait_for()
            cards=grades.locator("article[data-game-id]")
            assert grades.locator(".confidenceTierBadge").count()==len(ranked)
            assert grades.get_by_role("button",name="Sort by time").get_attribute("aria-pressed")=="true"
            time_order=cards.evaluate_all("els=>els.map(e=>e.getAttribute('data-game-id'))")
            grades.get_by_role("button",name="Sort by tier").click()
            assert cards.evaluate_all("els=>els.map(e=>e.getAttribute('data-game-id'))")==expected_ids
            assert grades.locator(".confidenceTierBadge").evaluate_all("els=>els.map(e=>e.dataset.tier)")==expected_tiers
            grades.get_by_role("button",name="Sort by time").click()
            assert cards.evaluate_all("els=>els.map(e=>e.getAttribute('data-game-id'))")==time_order
            page.goto(origin+"/?sport=NCAAM&tab=Full+Slate")
            # All historical cards may be inside a collapsed completed-games accordion.
            completed=page.locator(".completedGames")
            if completed.count() and not completed.get_attribute("open"):
                if completed.get_attribute("open") is None:completed.locator(":scope > summary").click()
            projection=page.locator(".ncaamAstra,.astraSlateTile")
            projection.first.wait_for()
            assert page.locator(".nflAstraMarkets .confidenceTierBadge").count()==len(ranked)
            for v in ranked:
                row=projection.locator(".nflAstraMarkets") if projection.count()==1 else page.locator(f'article[data-game-id="{v["gameId"]}"] .nflAstraMarkets')
                name="Spread projection" if v["confidenceTier"]["market"]=="S" else "Total projection"
                badge=row.get_by_label(name,exact=True).locator(".confidenceTierBadge")
                assert badge.count()==1 and badge.get_attribute("data-tier")==v["confidenceTier"]["tier"]
                assert badge.evaluate("e=>e.offsetWidth<=e.parentElement.clientWidth"),(width,badge.inner_text())
            assert page.evaluate("document.documentElement.scrollWidth<=innerWidth"),width
            page.goto(origin+"/?sport=NCAAM&tab=Records")
            tiers=page.get_by_role("region",name="Graded Plays by confidence tier")
            tiers.wait_for()
            assert tiers.locator(".confidenceTierRecord").count()==5
            for tier in ["Diamond","Platinum","Gold","Silver","Bronze"]:
                tile=tiers.get_by_label(tier+" tier record")
                assert tile.get_by_text(tier,exact=False).count()
                subset=[r for r in records["rows"] if r.get("confidenceTier",{}).get("tier")==tier]
                w=sum(r["result"]=="W" for r in subset);l=sum(r["result"]=="L" for r in subset);p=sum(r["result"]=="P" for r in subset)
                assert f"{w}–{l}–{p}" in tile.inner_text()
                assert tile.evaluate("e=>e.scrollWidth<=e.clientWidth")
            assert page.evaluate("document.documentElement.scrollWidth<=innerWidth"),width
            assert not errors,errors
            page.close()
            print(f"{width}px: time/tier sort, market badges, five tier records, no runtime errors or horizontal overflow")
        browser.close()
finally:
    server.terminate()
    server.wait(timeout=10)
