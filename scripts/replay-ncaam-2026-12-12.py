"""Offline only. Print the Dec 12 display fixture using the pinned private projection kit."""
import argparse
from collections import Counter
from hashlib import sha256
import json
from pathlib import Path
import sys
from zipfile import ZipFile

DAY = "2026-12-12"
KIT = "aafb03df51a9062ab82f75cf23ed2b86529adc9cc10c794d742acae8ef83fa5f"
SCORER = "4da3ef2158a3aa553f41e6a319bbb39018e67956a9c7fe8e0c5f497717d07c12"
EXPECTED = {"401924915": 5.5, "401924747": 8.5, "401925714": 33.5}


def require(ok, why):
    if not ok:
        raise ValueError(why)


def main():
    args = argparse.ArgumentParser(description=__doc__)
    args.add_argument("kit", type=Path)
    args.add_argument("--original", type=Path, help="Optional full capture folder for independent parity check")
    options = args.parse_args()
    require(sha256(options.kit.read_bytes()).hexdigest() == KIT, "Wrong kit")
    with ZipFile(options.kit) as z:
        require(sha256(z.read("EZPZ_Projections.py")).hexdigest() == SCORER, "Wrong scorer")
        folder = f"data/{DAY}/"
        board, schedule = (json.loads(z.read(folder + name)) for name in ("board.json", "schedule.json"))
        stamp = z.read(folder + "time.txt").decode().strip()
        hashes = z.read(folder + "source_hashes.txt").decode().splitlines()[1:]

    sys.path.insert(0, str(options.kit.resolve()))
    import EZPZ_Projections as model

    # The compact kit excludes results. An optional full capture must reproduce every output.
    slate = model.slate(board, schedule, stamp, False)
    if options.original:
        raw = {}
        for line in hashes:
            digest, name = line.split()
            body = (options.original / name).read_bytes()
            require(sha256(body).hexdigest() == digest, name)
            raw[name] = json.loads(body)
        require(model.slate(raw["board.json"], raw["schedule.json"], stamp, False) == slate, "Replay drift")
        board = raw["board.json"]

    market = board["ncaamMarket"]
    games = {g["Game ID"]: g for g in market["games"]}
    require(market["date"] == DAY and len(games) == len(slate) == 91, "Wrong slate")
    output, picks = {}, {}
    counts = Counter()
    for r in slate:
        key = r["id"]
        g = games[key]
        require(g["Game Key"] == f"{DAY}|ncaam|{key}" and key not in output and g["Date"] == DAY, key)
        entry = output[key] = dict(away=g["Away Team"], home=g["Home Team"], awayId=g["Away Team ID"],
                                   homeId=g["Home Team ID"], tip=g["Game Time"], neutral=g["Neutral Site"])
        if r["snapshot"] == "Unavailable":
            counts["unavailable"] += 1
            continue
        at, lock = r["quote_at"], r["forecast_at"] or None
        require(r["snapshot"] == "Frozen" and r["tip"] == g["Game Time"] and
                model.ms(at) <= model.ms(r["tip"]) - 900000, key)
        if lock:
            require(lock == at and model.ms(r["base_at"]) <= model.ms(at), key)
            if options.original:
                paired = [f for f in market["forecasts"] if f["gameId"] == key and f["lockedAt"] == at]
                require(len(paired) == 1 and paired[0]["away_id"] == entry["awayId"] and
                        paired[0]["home_id"] == entry["homeId"] and
                        paired[0]["market"]["as_of"] == paired[0]["market_tracking"]["decision_as_of"] == at, key)
        counts["paired" if lock else "market"] += 1
        if r["qualified"]:
            picks[key] = r["ats_line"]

        def home_probability(prefix):
            p = r[prefix + "_pct"] / 100
            return p if r[prefix + "_side"] == entry["home"] else 1 - p

        money = {s["Selection"]: float(s["Current Handle %"]) for s in market["splits"]
                 if s["Game ID"] == key and s["Market"] == "Spread"}
        entry.update(quoteAt=at, forecastAt=lock, primary=r["qualified"], marketHome=home_probability("market"),
                     combinedHome=home_probability("combined") if lock else None,
                     homeMoney=money[entry["home"]], awayMoney=money[entry["away"]],
                     homeLine=r["home_line"], total=r["posted_total"], homeSpread=-r["projected_home_margin"])

    require(counts == {"paired": 69, "market": 2, "unavailable": 20} and picks == EXPECTED, "Unexpected replay")
    # One self-contained matchup per line for review. No original forecasts or results.
    print("{\n" + ",\n".join(f'  "{key}": ' + json.dumps(entry, separators=(",", ":"), allow_nan=False)
                              for key, entry in sorted(output.items())) + "\n}")


if __name__ == "__main__":
    main()
