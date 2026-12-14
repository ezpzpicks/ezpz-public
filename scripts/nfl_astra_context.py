"""Read-only daily preflight. Writes JSON to stdout; never activates or grades."""
import argparse
import csv
import hashlib
import io
import json
import math
import zipfile
from datetime import date, datetime, timezone
from pathlib import Path
from statistics import mean
from urllib.request import urlopen
from zoneinfo import ZoneInfo

ET = ZoneInfo("America/New_York")
STUDY = "b0a5e4cb32173706a309468102bbccef45926d4a74b4b96d369fcfd54c86d51b"
Q = "3bd038f9c26c8e1558eb6a9630b5672796eb576a5f3611be04953334f86c5791"
GAMES = "https://raw.githubusercontent.com/nflverse/nfldata/master/data/games.csv"
ESPN = "https://site.api.espn.com/apis/site/v2/sports/football/nfl/scoreboard?dates={}&limit=1000"


def digest(raw):
    return hashlib.sha256(raw).hexdigest()


def require(condition, message):
    if not condition:
        raise ValueError(message)


def history(path):
    raw = path.read_bytes()
    require(digest(raw) == STUDY, "unrecognized study")
    with zipfile.ZipFile(io.BytesIO(raw)) as archive:
        q = archive.read("in/q.csv")
    require(digest(q) == Q, "history digest mismatch")
    return list(csv.DictReader(io.StringIO(q.decode())))


def form(prior, home, away):
    out = {}
    for span in (3, 8):
        for club, weight in ((home, 1), (away, -1)):
            games = [r for r in prior if club in (r["home"], r["away"])]
            require(len(games) >= span, "insufficient completed prior games")
            values = []
            for r in games[-span:]:
                side = 1 if r["home"] == club else -1
                margin, line = side * float(r["actual_margin"]), side * float(r["mm"])
                require(math.isfinite(line), "missing original market")
                error = margin - line
                values.append((margin, error, (error > 0) - (error < 0), line, abs(error)))
            for name, col in zip(("margin", "cover", "ats", "line", "abs_margin"), zip(*values)):
                key = name + str(span)
                out[key] = out.get(key, 0.) + mean(col) * (.5 if name == "abs_margin" else weight)
    return out


def context(day, board, schedule, q, now):
    events = board["events"]
    fixtures = [r for r in schedule if r["gameday"] == day]
    require(len(events) == len(fixtures) and {e["id"] for e in events} == {r["espn"] for r in fixtures}
            and len({r["espn"] for r in fixtures}) == len(events), "schedule coverage mismatch")
    if not events:
        return None
    season = int(fixtures[0]["season"])
    week = int(fixtures[0]["week"])
    require(all(r["game_type"] == "REG" and int(r["week"]) == week and int(r["season"]) == season
                for r in fixtures), "unsupported or mixed schedule")
    prior = sorted((r for r in q if int(r["season"]) == season and int(r["week"]) < week),
                   key=lambda r: (r["gameday"], r["game_id"]))
    expected = {r["game_id"]: r for r in schedule if r["game_type"] == "REG"
                and int(r["season"]) == season and int(r["week"]) < week}
    require(prior and len(prior) == len(expected) and {r["game_id"] for r in prior} == expected.keys(),
            "incomplete exact prior-week history")
    for r in prior:
        s = expected[r["game_id"]]
        require((s["home_team"], s["away_team"], s["gameday"], int(s["week"])) ==
                (r["home"], r["away"], r["gameday"], int(r["week"])) and r["gameday"] < day
                and int(s["home_score"]) == int(r["home_final"]) and int(s["away_score"]) == int(r["away_final"])
                and int(r["actual_margin"]) == int(s["home_score"]) - int(s["away_score"]), "history identity or result mismatch")
    games = []
    for e in sorted(events, key=lambda item: item["id"]):
        c, = e["competitions"]
        s, = [r for r in fixtures if r["espn"] == e["id"]]
        tip = datetime.fromisoformat(c["date"])
        local = tip.astimezone(ET)
        require(tip.utcoffset() is not None and local.date().isoformat() == day 
                and c["timeValid"] is True and e["date"] == c["date"] and c["id"] == e["id"]
                and e["season"]["year"] == season and e["season"]["type"] == 2 and e["week"]["number"] == week
                and local.strftime("%H:%M") == s["gametime"], "scheduled identity or kickoff mismatch")
        teams = {r["homeAway"]: r["team"]["abbreviation"] for r in c["competitors"]}
        home, away = s["home_team"], s["away_team"]
        aliases = {"LAR": "LA", "WSH": "WAS"}
        require(len(c["competitors"]) == 2 and home != away and
                [aliases.get(teams[k], teams[k]) for k in ("home", "away")] == [home, away]
                and s["location"] in ("Home", "Neutral") and c["neutralSite"] is (s["location"] == "Neutral")
                and s["div_game"] in ("0", "1"), "ordered team or venue mismatch")
        if tip <= now:
            continue
        require(e["status"]["type"]["name"] == "STATUS_SCHEDULED", "unconfirmed upcoming game status")
        def rest(club):
            last = max(r["gameday"] for r in prior if club in (r["home"], r["away"]))
            return (local.date() - date.fromisoformat(last)).days
        require(rest(home) == int(s["home_rest"]) and rest(away) == int(s["away_rest"]), "rest mismatch")
        games.append(dict(id=e["id"], home=home, away=away, tip=c["date"], neutral=int(c["neutralSite"]),
                          div=int(s["div_game"]), home_rest=rest(home), away_rest=rest(away), lag=form(prior, home, away)))
    require(len({g[k] for g in games for k in ("home", "away")}) == 2 * len(games), "duplicate team")
    if not games:
        return None
    return dict(date=day, season=season, week=week, priorThrough=prior[-1]["gameday"], qSha256=Q, games=games)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("study", type=Path)
    args = parser.parse_args()
    day = datetime.now(ET).date().isoformat()
    def fetch(url):
        with urlopen(url, timeout=25) as response:
            return response.read()
    scoreboard = fetch(ESPN.format(day.replace("-", "")))
    schedule = fetch(GAMES)
    now = datetime.now(timezone.utc)
    require(now.astimezone(ET).date().isoformat() == day, "date changed during read")
    result = context(day, json.loads(scoreboard), list(csv.DictReader(io.StringIO(schedule.decode()))),
                     history(args.study), now)
    print(json.dumps(dict(context=result, observedAt=now.isoformat(), scoreboardSha256=digest(scoreboard),
                          scheduleSha256=digest(schedule)), allow_nan=False))


if __name__ == "__main__":
    main()
