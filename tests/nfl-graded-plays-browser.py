"""Offline phone smoke. Start this revision locally and supply a saved NFL board for the page shell."""
import argparse
import json
import os
import subprocess
import time
from contextlib import contextmanager
from urllib.request import urlopen
from pathlib import Path
from urllib.parse import urlsplit

from playwright.sync_api import sync_playwright

parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument("board", type=Path)
parser.add_argument("--origin", default="http://127.0.0.1:3289")
parser.add_argument("--serve", action="store_true", help="Start the local production build on loopback for this test.")
parser.add_argument("--chromium")
parser.add_argument("--screenshot", type=Path)
args = parser.parse_args()
assert urlsplit(args.origin).hostname in ("127.0.0.1", "localhost")
board = json.loads(args.board.read_bytes())
date = "2031-12-04"
board.update(today=date, bestPlays=[], slateToday=[{
    "Game ID":"12345", "Game":"Kansas City Chiefs @ Los Angeles Rams", "Away Team":"Kansas City Chiefs",
    "Home Team":"Los Angeles Rams", "Date":date, "Game Time":"4:15 PM", "Completed":"FALSE",
}])
card = dict(date=date, gameId="12345", away="KC", home="LA", tipoff=date+"T21:15:00.000Z",
            source="Pregame snapshot", confirmedAt=date+"T20:57:00Z", publishedAt=date+"T21:01:00Z", markets=[
                dict(market="Spread",grade="A",side="KC",line=3,edge=-7.1),
                dict(market="Total",grade="B",side="Under",line=45,edge=-4)])
decisions = []
provisional = [{**card,"expiresAt":int(time.time()*1000)+600000}]
@contextmanager
def server():
    if not args.serve:
        yield
        return
    root=Path(__file__).resolve().parents[1]
    port=str(urlsplit(args.origin).port)
    env={"PATH":os.environ["PATH"],"HOME":os.environ["HOME"],"NEXT_TELEMETRY_DISABLED":"1"}
    process=subprocess.Popen([str(root/"node_modules/.bin/next"),"start","--hostname","127.0.0.1","--port",port],
                             cwd=root,env=env,stdout=subprocess.DEVNULL)
    try:
        for _ in range(100):
            if process.poll() is not None:
                raise RuntimeError("Local Next.js server exited")
            try:
                with urlopen(args.origin, timeout=1):
                    break
            except OSError:
                time.sleep(.2)
        yield
    finally:
        process.terminate()
        process.wait(timeout=15)

with server(), sync_playwright() as pw:
    browser = pw.chromium.launch(executable_path=args.chromium, args=["--no-sandbox","--disable-dev-shm-usage"])
    page = browser.new_page(viewport={"width":390,"height":844},is_mobile=True,has_touch=True)
    def offline(route):
        url=urlsplit(route.request.url)
        if url.hostname != urlsplit(args.origin).hostname:
            return route.abort()
        if url.path == "/api/sport-public-data":
            return route.fulfill(json=board)
        if url.path == "/api/nfl-graded-plays":
            assert url.query == "date="+date
            return route.fulfill(json={"date":date,"enabled":True,"decisions":decisions,"pendingAdjustedGrades":provisional})
        if url.path in ("/api/nfl-pending-game-plays","/api/nfl-player-props"):
            return route.fulfill(json={"ok":True,"plays":[],"props":[]})
        if url.path.startswith("/api/"):
            return route.fulfill(status=503,json={"ok":False})
        return route.continue_()
    page.route("**/*",offline)
    page.clock.install()
    page.goto(args.origin+"/?sport=NFL&tab=Graded+Plays",wait_until="domcontentloaded")
    grades=page.get_by_role("region",name="NFL Graded Plays")
    grades.get_by_text("Provisional A · KC +3",exact=True).wait_for()
    assert grades.get_by_text("Pending",exact=True).count()==2
    provisional[0]["markets"]=[dict(market="Spread",grade="B",side="LA",line=-3,edge=4)]
    page.clock.fast_forward(61000)
    grades.get_by_text("Provisional B · LA -3",exact=True).wait_for()
    assert not grades.get_by_text("Provisional A",exact=False).count()
    provisional.clear()
    page.clock.fast_forward(61000)
    grades.get_by_text("No verified NFL grade decision",exact=False).wait_for()
    decisions[:]=[card]
    provisional[:]=[{**card,"expiresAt":int(time.time()*1000)+600000}]
    page.clock.fast_forward(61000)
    grades.get_by_text("Grade A · KC +3",exact=True).wait_for()
    assert not grades.get_by_text("Pending",exact=True).count()
    provisional.clear()

    grades.get_by_text("Grade B · Under 45",exact=True).wait_for()
    assert grades.get_by_text("Pregame snapshot",exact=False).count()==2
    assert grades.evaluate("(e)=>e.scrollWidth<=390")
    if args.screenshot:
        page.screenshot(path=args.screenshot)
    page.get_by_role("button",name="Picks",exact=True).first.click()
    assert not grades.count()
    page.get_by_role("button",name="Graded Plays",exact=True).first.click()
    grades.get_by_text("Grade A · KC +3",exact=True).wait_for()
    for records,expected in [([{**card,"gameId":"000"}],"No verified NFL grade decision"),
                             ([{**card,"markets":[]}],"No spread or total reached a grade")]:
        decisions[:]=records
        page.reload(wait_until="domcontentloaded")
        grades.get_by_text(expected,exact=False).wait_for()
        assert grades.get_by_text("Grade A",exact=False).count()==0
    browser.close()
print("Passed 390px NFL Graded Plays navigation, A/B display, receipt source, official-tab separation, wrong event and no qualifiers.")
