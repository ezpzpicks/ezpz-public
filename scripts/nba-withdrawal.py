"""Append an official Out to the NBA scouting display ledger before tip."""
import argparse
import json
import os
import re
import subprocess
from datetime import datetime, timezone
from pathlib import Path
from tempfile import NamedTemporaryFile
from urllib.request import urlopen
from zoneinfo import ZoneInfo

ROOT = Path(__file__).resolve().parents[1]
FILE = ROOT / "data/nba-prop-withdrawals.json"
ET = ZoneInfo("America/New_York")
BASE = "https://ak-static.cms.nba.com/referee/injury/Injury-Report_"
TEAMS = dict(pair.split(":") for pair in (
    "ATL:Atlanta Hawks|BOS:Boston Celtics|BKN:Brooklyn Nets|CHA:Charlotte Hornets|CHI:Chicago Bulls|"
    "CLE:Cleveland Cavaliers|DAL:Dallas Mavericks|DEN:Denver Nuggets|DET:Detroit Pistons|GSW:Golden State Warriors|"
    "HOU:Houston Rockets|IND:Indiana Pacers|LAC:LA Clippers|LAL:Los Angeles Lakers|MEM:Memphis Grizzlies|"
    "MIA:Miami Heat|MIL:Milwaukee Bucks|MIN:Minnesota Timberwolves|NOP:New Orleans Pelicans|NYK:New York Knicks|"
    "OKC:Oklahoma City Thunder|ORL:Orlando Magic|PHI:Philadelphia 76ers|PHX:Phoenix Suns|POR:Portland Trail Blazers|"
    "SAC:Sacramento Kings|SAS:San Antonio Spurs|TOR:Toronto Raptors|UTA:Utah Jazz|WAS:Washington Wizards"
).split("|"))


def need(condition, message):
    if not condition:
        raise ValueError(message)


def fetch(url):
    with urlopen(url, timeout=30) as response:
        need(response.url == url, "unexpected redirect")
        return response.read()


def latest(now):
    day = now.astimezone(ET)
    index = fetch("https://www.nba.com/players/injury-report").decode()
    pattern = re.escape(BASE + day.strftime("%Y-%m-%d_")) + r"(\d\d_\d\d[AP]M)\.pdf"
    candidates = []
    for match in re.finditer(pattern, index):
        stamp = datetime.strptime(day.strftime("%Y-%m-%d ") + match[1], "%Y-%m-%d %I_%M%p").replace(tzinfo=ET)
        if stamp <= now:
            candidates.append((stamp, match[0]))
    need(candidates, "no official filing today")
    return max(candidates)


def verify_text(text, f, stamp):
    need("Injury Report: " + stamp.strftime("%m/%d/%y %I:%M %p") in text, "wrong report header")
    game_day = game = team = None
    hits = []
    for line in text.splitlines():
        cols = re.split(r"\s{2,}", line.strip())
        for i, col in enumerate(cols):
            if re.fullmatch(r"\d\d/\d\d/\d{4}", col):
                game_day = datetime.strptime(col, "%m/%d/%Y").date().isoformat()
                game = team = None
            if re.fullmatch(r"[A-Z]{2,3}@[A-Z]{2,3}", col):
                game, team = col, None
            if col in TEAMS.values():
                team = col
            if ", " in col and i+1 < len(cols):
                last, first = col.split(", ", 1)
                if (game_day, game, team, first+" "+last) == (f["date"], f["away"]+"@"+f["home"], TEAMS[f["team"]], f["player"]):
                    hits.append(cols[i+1])
    need(hits == ["Out"], "latest filing lacks one exact team/game/player Out")


def run():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("mode", choices=["append", "check"])
    parser.add_argument("event")
    parser.add_argument("player")
    args = parser.parse_args()
    ledger = json.loads((ROOT/"data/nba-prop-editorial.json").read_text())
    matches = [f for f in ledger if f["kind"] == "finding" and (f["eventId"], f["playerId"]) == (args.event, args.player)]
    need(matches, "unknown scouting identity")
    f = matches[0]
    keys = ["date", "eventId", "playerId", "player", "team", "tip"]
    need(all(all(m[k] == f[k] for k in keys + ["away", "home"]) for m in matches), "conflicting scouting identity")
    now = lambda: datetime.now(timezone.utc)
    tip = datetime.fromisoformat(f["tip"].replace("Z", "+00:00"))
    need(now() < tip, "game tip passed")
    stamp, url = latest(now())
    pdf = fetch(url)
    text = subprocess.run(["pdftotext", "-layout", "-", "-"], input=pdf, capture_output=True, check=True, timeout=30).stdout.decode()
    verify_text(text, f, stamp)
    reviewed = now()
    need(reviewed < tip, "game tip passed during verification")
    identity = {k: f[k] for k in keys}
    rows = json.loads(FILE.read_text())
    existing = [r for r in rows if (r["eventId"], r["playerId"]) == (args.event, args.player)]
    if args.mode == "check":
        need(len(existing) == 1 and all(existing[0][k] == v for k,v in identity.items()) and existing[0]["status"] == "Out", "missing matching withdrawal")
    else:
        need(not existing, "already withdrawn")
        rows.append(dict(identity, sport="NBA", status="Out", source=url, reviewedAt=reviewed.isoformat()))
        with NamedTemporaryFile(mode="w", dir=FILE.parent, delete=False) as tmp:
            json.dump(rows, tmp, indent=2, ensure_ascii=False)
            tmp.write("\n")
        os.replace(tmp.name, FILE)
    print(f["player"], "Out", url)


if __name__ == "__main__":
    run()
