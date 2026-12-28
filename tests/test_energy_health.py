"""scripts/check_energy_health.py: each kind of failure is reported, known ones are muted only until their review date."""
import importlib.util
import json
import tempfile
import unittest
from datetime import datetime, timedelta, timezone
from pathlib import Path

try:
    import yaml
except ImportError:      # pragma: no cover
    yaml = None

ROOT = Path(__file__).parents[1]
spec = importlib.util.spec_from_file_location("energy_health", ROOT / "scripts" / "check_energy_health.py")
m = importlib.util.module_from_spec(spec)
spec.loader.exec_module(m)

NOW = datetime(2026, 12, 10, 20, 0, tzinfo=timezone.utc)      # 12:00 PST
CONFIG = [("a", "MAC1", ["3", "76"]), ("b", "MAC2", ["3"])]
REG = {"buildings": {k: {"periods": [{"mac": mac, "valid_from": "2026-10-23 17:30:00", "valid_to": None, "expected": e}]}
                     for k, mac, e in CONFIG}}


class Health(unittest.TestCase):
    def setUp(self):
        t = tempfile.TemporaryDirectory()
        self.addCleanup(t.cleanup)
        self.d = Path(t.name)
        self.feed = {"generated_at": "2026-12-10 19:50:00", "buildings": {
            "a": {"kw": 50.0, "timestamp": "2026-12-10 11:45:00", "meter": "3+76"},
            "b": {"kw": 9.0, "timestamp": "2026-12-10 11:45:00", "meter": "3"}}}
        self.hist = {b: self.series(kw) for b, kw in (("a", 50.0), ("b", 9.0))}
        self.building = {"generated_at": "2026-12-10 19:50:00", "summary": {}}

    @staticmethod
    def series(kw, hours=24, flat=False):
        end = datetime(2026, 12, 10, 11, 45)
        n = hours * 4
        return [{"ts": str(end - timedelta(minutes=15 * i)), "kw": kw if flat or i % 2 == 0 else kw + 1} for i in range(n)][::-1]

    def keys(self, registry=REG, config=CONFIG):
        for name, d in (("campus_energy", self.feed), ("campus_energy_history", self.hist), ("building_data", self.building)):
            if d is not None:
                (self.d / (name + ".json")).write_text(json.dumps(d), encoding="utf-8")
        return [p[0] for p in m.check(self.d, registry, config, NOW)]

    def test_a_good_feed_has_no_problem(self):
        self.assertEqual(self.keys(), [])

    def test_stale_collector_and_missing_file(self):
        self.feed["generated_at"] = "2026-12-10 13:00:00"
        self.building = None
        self.assertEqual(self.keys(), ["stale:campus_energy", "unreadable:building_data"])

    def test_collector_runs_but_readings_stand_still(self):
        for r in self.feed["buildings"].values():
            r["timestamp"] = "2026-12-10 03:00:00"
        self.assertIn("stale:readings", self.keys())

    def test_lost_meter(self):
        self.feed["buildings"]["a"]["meter"] = "76"
        self.assertEqual(self.keys(), ["lost_meter:a:3"])

    def test_a_meter_missing_in_one_run_only_is_not_reported(self):
        a = self.feed["buildings"]["a"]
        for runs, want in ((1, []), (2, ["lost_meter:a:3"]), (0, ["lost_meter:a:3"])):
            a.update(meter="76", partial_runs=runs)
            self.assertEqual(self.keys(), want, runs)

    def test_silent_building(self):
        self.feed["buildings"]["a"]["timestamp"] = "2026-12-09 10:00:00"
        self.assertEqual(self.keys(), ["silent:a"])
        self.feed["buildings"]["a"].update(timestamp="2026-12-10 11:45:00", kw=None)
        self.assertEqual(self.keys(), ["silent:a"])

    def test_flat_line(self):
        self.hist["a"] = self.series(50.0, 13, True)
        self.assertEqual(self.keys(), ["flat:a"])
        self.hist["a"] = self.series(50.0, 5, True)              # a working meter does this at night
        self.assertEqual(self.keys(), [])
        self.feed["buildings"]["a"]["kw"], self.hist["a"] = 0.0, self.series(0.0, 7, True)
        self.assertEqual(self.keys(), ["flat:a"])

    def test_scope_change(self):
        self.assertEqual(self.keys(config=[("a", "OTHER", ["3", "76"]), CONFIG[1]]), ["scope:a"])
        self.assertEqual(self.keys(config=[("a", "MAC1", ["76"]), CONFIG[1]]), ["scope:a"])
        self.feed["buildings"]["b"]["meter"] = "3+77"
        self.assertEqual(self.keys(), ["scope:b"])

    def test_future_stamps_and_a_converted_clock(self):
        self.feed["buildings"]["a"]["timestamp"] = "2026-12-10 19:45:00"
        self.feed["export_clock_offset_h"] = 8
        self.assertEqual(self.keys(), ["clock", "clock:a"])

    def test_known_issue_is_muted_until_its_review_date_and_reported_when_gone(self):
        known = {"issues": [{"key": "silent:b", "since": "2026-10-24", "note": "n", "review_by": "2026-12-31"}]}
        p = [("silent:b", "b", "no reading"), ("flat:a", "a", "flat")]
        new, muted, notes = m.judge(p, known, "2026-12-10")
        self.assertEqual((len(new), len(muted), notes), (1, 1, []))
        self.assertEqual(len(m.judge(p, known, "2027-01-01")[0]), 2)
        self.assertIn("no longer occurs", m.judge(p[1:], known, "2026-12-10")[2][0])
        known["issues"][0]["intermittent"] = True
        self.assertEqual(m.judge(p[1:], known, "2026-12-10")[2], [])
        self.assertEqual(len(m.judge(p, known, "2027-01-01")[0]), 2)

    def test_the_collector_and_the_published_registry_agree(self):
        import bmo_fetch_campus as c
        config = [(b["id"], b["mac"], [str(x) for x in b["meters"]]) for b in c.BUILDINGS]
        problems = m.check(self.d, m.rules.load_registry(), config, NOW)
        self.assertEqual([p for p in problems if p[0].startswith("scope:")], [])

    @unittest.skipIf(yaml is None, "PyYAML not installed")
    def test_workflow_reads_only_and_can_fail(self):
        wf = yaml.safe_load((ROOT / ".github/workflows/bmo-health.yml").read_text(encoding="utf-8"))
        self.assertEqual(wf["permissions"], {"contents": "read"})
        steps = wf["jobs"]["health"]["steps"]
        self.assertNotIn("secrets.", json.dumps(steps))
        run = next(s for s in steps if "check_energy_health.py" in s.get("run", ""))
        self.assertNotIn("continue-on-error", run)
        self.assertNotIn("||", run["run"])


if __name__ == "__main__":
    unittest.main()
