"""Verify one missing official NFL final. Persist evidence only, never an outcome."""
import argparse
import json
import os
import re
import subprocess
from datetime import datetime, timezone
from pathlib import Path
from tempfile import NamedTemporaryFile
from urllib.parse import urlencode
from zoneinfo import ZoneInfo

DATA = Path(__file__).resolve().parents[1] / "data"
LEDGER = DATA / "nfl-approved-game-finals.json"
ET = ZoneInfo("America/New_York")


def require(ok, message):
    if not ok:
        raise ValueError(message)


def get(url):
    return subprocess.check_output(["curl", "--fail", "--silent", "--show-error", "--proto", "=https", "--max-time", "30", url])


def instant(stamp):
    dt = datetime.fromisoformat(stamp.replace("Z", "+00:00"))
    require(dt.tzinfo is not None, "timestamp requires timezone")
    return dt


def verify(p, event, book, now):
    require(re.fullmatch(r"[0-9]{9}", event) and re.fullmatch(r"[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}", book), "invalid league IDs")
    start = instant(p["gameTime"])
    require(p["sport"] == "NFL" and p["status"] == "approved" and p["market"] in ("Spread", "Total", "Moneyline") and
            p.get("result") in (None, "PENDING") and instant(p["approvedAt"]) < start < now and
            re.findall(r"(?:^|_)([0-9]{9})(?=_|$)", p["id"]) == [event] and
            start.astimezone(ET).date().isoformat() == p["date"], "ineligible frozen pick or date")
    source = "https://site.api.espn.com/apis/site/v2/sports/football/nfl/summary?event=" + event
    summary = json.loads(get(source))["header"]
    game, = summary["competitions"]
    require(str(summary["id"]) == game["id"] == event and game["status"]["type"]["completed"] is True and
            game["status"]["type"]["name"] == "STATUS_FINAL" and instant(game["date"]) == start, "wrong ESPN game or not final")
    teams = {}
    for k in ("away", "home"):
        t, = [t for t in game["competitors"] if t["homeAway"] == k]
        require(re.fullmatch(r"\d+", str(t["score"])), "invalid score")
        teams[k] = dict(name=t["team"]["displayName"], score=int(t["score"]))
    away, home = teams["away"]["name"], teams["home"]["name"]
    require(len(game["competitors"]) == 2 and p["game"] == away + " @ " + home, "ordered matchup mismatch")
    league = "https://static.www.nfl.com/gamecenter/" + book + ".pdf"
    page = subprocess.run(["pdftotext","-layout","-f","1","-l","1","-","-"],input=get(league),capture_output=True,check=True,timeout=20).stdout.decode()
    match = re.search(r"^Date:\s+\w+, (\d+/\d+/\d+)\s+"+re.escape(away+" at "+home)+r"\s+Start Time:\s+(\d+:\d+ [AP]M) ([A-Z]+)\s*$",page,re.M)
    zones={"PST":-8,"PDT":-7,"MST":-7,"MDT":-6,"CST":-6,"CDT":-5,"EST":-5,"EDT":-4,"GMT":0}
    require(match and match[3] in zones,"unknown gamebook kickoff or matchup")
    from datetime import timedelta
    observed_start=datetime.strptime(match[1]+" "+match[2],"%m/%d/%Y %I:%M %p").replace(tzinfo=timezone(timedelta(hours=zones[match[3]])))
    # ESPN publishes the scheduled kickoff; the gamebook reports the actual
    # opening kickoff, commonly two minutes later. Both sources must still
    # match the signed event, ordered teams, Eastern date and final score.
    require(start <= observed_start <= start + timedelta(minutes=5) and
            observed_start.astimezone(ET).date().isoformat() == p["date"] and
            instant(p["approvedAt"]) < observed_start < now, "gamebook kickoff mismatch")
    for side, label in [("away","VISITOR"),("home","HOME")]:
        row, = re.findall(r"^"+label+r":\s+"+re.escape(teams[side]["name"])+r"\s+([\d \t]+)$",page,re.M)
        scores=list(map(int,row.split()))
        require(len(scores)>=5 and sum(scores[:-1])==scores[-1]==teams[side]["score"],"gamebook score mismatch")
    return dict(pickId=p["id"],sport="NFL",date=p["date"],gameId=event,gameTime=p["gameTime"],completed=True,status="STATUS_FINAL",
                **teams,source=source,gamebook=league,
                **({"actualGameTime": observed_start.astimezone(timezone.utc).isoformat()} if observed_start != start else {}))


def confirm_pending(p):
    api="https://ezpzpicks.com/api/ezpz-picks?"+urlencode(dict(sport="NFL",date=p["date"]))
    board=json.loads(get(api))
    live,=[x for x in board["picks"] if x["id"]==p["id"]]
    require(board["ok"] and board["selectionPolicy"]=="manually-approved-only" and live["pickCategory"]=="manual" and
            live["result"]=="PENDING" and all(live[k]==p[k] for k in ("sport","date","game","gameTime","market","selection","line","odds","approvedAt","status")), "public approval missing, settled or changed")


def main():
    parser=argparse.ArgumentParser(description=__doc__)
    sub=parser.add_subparsers(dest="mode",required=True)
    append=sub.add_parser("append");append.add_argument("pick");append.add_argument("gamebook_uuid")
    check=sub.add_parser("check");check.add_argument("previous",type=Path)
    args=parser.parse_args()
    rows=json.loads(LEDGER.read_text())
    picks=json.loads((DATA/"manual-ezpz-picks.json").read_text())["picks"]
    require(len({r["pickId"] for r in rows})==len(rows),"duplicate receipt")
    now=datetime.now(timezone.utc)
    if args.mode=="check":
        old=json.loads(args.previous.read_text())
        require(rows[:len(old)]==old,"deployed prefix changed")
        for r in rows[len(old):]:
            p,=[x for x in picks if x["id"]==r["pickId"]]
            confirm_pending(p)
            expected=verify(p,r["gameId"],r["gamebook"].split("/")[-1].removesuffix(".pdf"),now)
            require(instant(p["gameTime"])<instant(r["observedAt"])<=now and r==dict(expected,observedAt=r["observedAt"]),"invalid receipt")
        return
    p,=[x for x in picks if x["id"]==args.pick]
    event,=re.findall(r"(?:^|_)([0-9]{9})(?=_|$)",args.pick)
    expected=verify(p,event,args.gamebook_uuid,now)
    previous=[r for r in rows if r["pickId"]==args.pick]
    if previous:
        require(previous==[dict(expected,observedAt=previous[0]["observedAt"])],"conflicting receipt")
        print("Already verified");return
    confirm_pending(p)
    rows.append(dict(expected,observedAt=datetime.now(timezone.utc).isoformat()))
    with NamedTemporaryFile(mode="w",dir=DATA,delete=False) as tmp:
        json.dump(rows,tmp,indent=2);tmp.write("\n")
    os.replace(tmp.name,LEDGER)
    print(event,expected["away"],expected["home"])

if __name__=="__main__":
    main()
