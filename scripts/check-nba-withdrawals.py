"""Check immutable prefix and corroborate every addition with its official PDF."""
import importlib.util
import json
import re
import sys
import subprocess
from datetime import datetime, timezone
from pathlib import Path

spec = importlib.util.spec_from_file_location("intake", Path(__file__).with_name("nba-withdrawal.py"))
intake = importlib.util.module_from_spec(spec)
spec.loader.exec_module(intake)
old = json.loads(Path(sys.argv[1]).read_text())
rows = json.loads(intake.FILE.read_text())
intake.need(isinstance(rows, list) and rows[:len(old)] == old, "withdrawal ledger prefix changed")
ledger = json.loads((intake.ROOT/"data/nba-prop-editorial.json").read_text())
for r in rows[len(old):]:
    keys = ["eventId","playerId","player","date","team","tip"]
    intake.need(set(r) == set(keys + ["sport","status","source","reviewedAt"]), "unknown withdrawal fields")
    intake.need(r["sport"] == "NBA" and r["status"] == "Out", "unsupported withdrawal")
    matches = [f for f in ledger if f["kind"] == "finding" and all(f[k] == r[k] for k in keys)]
    intake.need(matches and sum((x["eventId"], x["playerId"]) == (r["eventId"], r["playerId"]) for x in rows) == 1, "invalid identity")
    m = re.fullmatch(re.escape(intake.BASE) + r"(\d{4}-\d\d-\d\d_\d\d_\d\d[AP]M)\.pdf", r["source"])
    intake.need(m, "unofficial source")
    issued = datetime.strptime(m[1], "%Y-%m-%d_%I_%M%p").replace(tzinfo=intake.ET)
    reviewed = datetime.fromisoformat(r["reviewedAt"])
    tip = datetime.fromisoformat(r["tip"].replace("Z", "+00:00"))
    intake.need(issued.date() == reviewed.astimezone(intake.ET).date() and issued <= reviewed <= datetime.now(timezone.utc) < tip, "invalid report/review/tip timing")
    text = subprocess.run(["pdftotext","-layout","-","-"], input=intake.fetch(r["source"]), capture_output=True, check=True, timeout=30).stdout.decode()
    intake.verify_text(text, matches[0], issued)
    intake.need(datetime.now(timezone.utc) < tip, "tip passed")
