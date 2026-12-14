import sys
import unittest
from datetime import datetime, timezone
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
from nfl_astra_context import context

class ContextTests(unittest.TestCase):
    def setUp(self):
        self.now = datetime(2026, 12, 14, 15, tzinfo=timezone.utc)
        self.schedule = []
        self.q = []
        for i in range(8):
            day = f"2026-11-{i+12:02}"
            self.schedule.append(dict(game_id=str(i), season="2026", week=str(i+1), game_type="REG",
                                      gameday=day, home_team="JAX", away_team="PIT", home_score="20", away_score="17"))
            self.q.append(dict(game_id=str(i), season="2026", week=str(i+1), gameday=day,
                               home="JAX", away="PIT", home_final="20", away_final="17", actual_margin="3", mm="1.5"))

    def make(self, day, week=9):
        stamp = f"{day}T22:00Z"
        e = dict(id="123", date=stamp, season=dict(year=2026,type=2), week=dict(number=week),
                 status=dict(type=dict(name="STATUS_SCHEDULED")), competitions=[dict(id="123", date=stamp,
                 timeValid=True, neutralSite=False, competitors=[dict(homeAway=k, team=dict(abbreviation=t))
                 for k,t in (("home","JAX"),("away","PIT"))])])
        rest = (datetime.fromisoformat(day)-datetime(2026,11,19)).days
        fixture = dict(game_id="next", espn="123", gameday=day, gametime="17:00", season="2026", week=str(week),
                       game_type="REG", home_team="JAX", away_team="PIT", location="Home", div_game="0",
                       home_rest=str(rest), away_rest=str(rest))
        return dict(events=[e]), self.schedule + [fixture]

    def test_same_week_dates_and_off_day(self):
        for day in ("2026-12-14","2026-12-15"):
            board, schedule = self.make(day)
            g, = context(day,board,schedule,self.q,self.now)["games"]
            self.assertEqual(g["lag"]["cover3"], 3)
        self.assertIsNone(context("2026-12-16", {"events":[]}, self.schedule, self.q,self.now))

    def test_rollover_requires_new_completed_week(self):
        day="2026-12-17"
        board,schedule=self.make(day,10)
        earlier=dict(self.schedule[-1], game_id="prev", week="9", gameday="2026-12-14")
        schedule.append(earlier)
        with self.assertRaisesRegex(ValueError,"incomplete"):
            context(day,board,schedule,self.q,self.now)
        schedule[-2].update(home_rest="3",away_rest="3")
        q=self.q+[dict(self.q[-1],game_id="prev",week="9",gameday="2026-12-14")]
        self.assertEqual(context(day,board,schedule,q,self.now)["priorThrough"],"2026-12-14")

    def test_mismatches_and_started_game(self):
        day="2026-12-14"
        b,s=self.make(day)
        self.assertIsNone(context(day,b,s,self.q,self.now.replace(hour=22)))
        with self.assertRaisesRegex(ValueError,"coverage"):
            context(day,{"events":[]},s,self.q,self.now)
        s[-1]["gametime"]="18:00"
        with self.assertRaisesRegex(ValueError,"kickoff"):
            context(day,b,s,self.q,self.now)

if __name__=="__main__":
    unittest.main()
