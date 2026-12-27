"""scripts/repair_history.py: dry by default, never in place, removes only what is proven wrong."""
import io
import json
import sys
import tempfile
import unittest
from contextlib import redirect_stdout
from pathlib import Path

ROOT = Path(__file__).parents[1]
sys.path.insert(0, str(ROOT / "scripts"))
import repair_history as rh  # noqa: E402

REG = {"version": 1, "buildings": {
    "grimes": {"periods": [{"mac": "G", "valid_to": None, "valid_from": None, "expected": ["3", "76", "77"]}]},
    "x": {"periods": [{"mac": "X", "valid_to": None, "valid_from": "2026-11-08 12:00:00", "expected": ["1", "2"]}]}}}


class Repair(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.root = Path(self.tmp.name)
        self.data = self.root / "data"
        (self.data / "history").mkdir(parents=True)
        (self.data / "archive").mkdir()
        self.day = self.data / "history" / "2026-11-09.json"
        self.day.write_text(json.dumps({"date": "2026-11-09", "timezone": "America/Los_Angeles", "buildings": {
            "grimes": [["2026-11-09 13:45:01", 160.0], ["2026-11-09 14:00:00", 53.3], ["2026-11-09 14:00:01", 169.3],
                       ["2026-11-09 14:15:00", 50.0], ["2026-11-09 18:00:00", 77.0]],
            "x": [["2026-11-08 11:00:00", 9.0], ["2026-11-09 08:00:00", 5.0], ["2026-11-09 09:00:00", 6.0], ["2026-11-09 10:00:00", 7.0]],
            "zz": [["2026-11-09 08:00:00", 1.0]]}}))
        def meter(rows):
            return {"latest": {"timestamp": rows[-1][0]}, "timeseries_kw": [{"t": t, "v": v} for t, v in rows]}
        t = ["2026-11-09 13:45:00", "2026-11-09 14:00:00", "2026-11-09 14:15:00", "2026-11-09 14:30:00"]
        (self.data / "archive" / "buildings_2026-11-09.json").write_text(json.dumps({
            "generated_at": "2026-11-09 22:40:00", "meters": {
                "3": meter([(x, 116.0) for x in t]), "76": meter([(x, 30.0) for x in t]),
                "77": meter([(t[0], 14.0), (t[1], 23.3), (t[2], 23.3)])}}))
        self.ev = {"clock_errors": {"2": 8}, "writes": {"x": {
            "2026-11-09 08:00:00": [[5.0, "1", "X", 1]],                 # lacks meter 2
            "2026-11-09 09:00:00": [[6.0, "1+2", "X", 2]]}}}             # a UTC stamp: really 01:00

    def run_main(self, *args):
        reg, ev = self.root / "reg.json", self.root / "ev.json"
        reg.write_text(json.dumps(REG))
        ev.write_text(json.dumps(self.ev))
        with redirect_stdout(io.StringIO()):
            return rh.main(["--data", str(self.data), "--registry", str(reg), "--evidence", str(ev), *args])

    def test_grimes_is_rebuilt_from_the_three_meters(self):
        days, rep = rh.repair(self.data, REG)
        self.assertEqual(days["2026-11-09"]["buildings"]["grimes"],
                         [["2026-11-09 13:45:00", 160.0], ["2026-11-09 14:00:00", 169.3], ["2026-11-09 14:15:00", 169.3],
                          ["2026-11-09 18:00:00", 77.0]])                 # 14:30 lacks meter 77: not invented
        g = rep["buildings"]["grimes"]
        self.assertEqual((g["unchanged"], g["replaced"], g["duplicate_or_extra_dropped"], g["unresolved"]), (2, 1, 1, 1))

    def test_a_per_meter_archive_written_in_utc_is_converted(self):
        f = self.data / "archive" / "buildings_2026-11-09.json"
        d = json.loads(f.read_text())
        d["generated_at"] = "2026-11-09 14:40:00"                         # = 06:40 Pacific, rows say 14:30
        f.write_text(json.dumps(d))
        got = rh.grimes_from_meters(self.data / "archive", ["3", "76", "77"])
        self.assertEqual(sorted(v[0] for v in got.values())[0], "2026-11-09 05:45:00")

    def test_only_proven_rows_go_and_partials_are_kept_apart(self):
        days, rep = rh.repair(self.data, REG, self.ev)
        day = days["2026-11-09"]
        self.assertEqual(day["buildings"]["x"], [["2026-11-09 01:00:00", 6.0], ["2026-11-09 10:00:00", 7.0]])
        self.assertEqual(day["partial"]["x"], [["2026-11-09 08:00:00", 5.0, "1"]])
        x = rep["buildings"]["x"]
        self.assertEqual((x["restored"], x["wrong_clock_dropped"], x["partial_moved"], x["unresolved"], x["previous_logger"]), (1, 1, 1, 1, 1))
        self.assertEqual(day["buildings"]["zz"], [["2026-11-09 08:00:00", 1.0]])            # not in the registry: untouched
        self.assertIn("repaired", day)

    def test_dry_run_writes_nothing_and_the_source_is_never_edited(self):
        before = self.day.read_bytes()
        self.run_main()
        self.assertEqual(sorted(p.name for p in self.root.iterdir()), ["data", "ev.json", "reg.json"])
        out = self.root / "fixed"
        self.run_main("--out", str(out))
        self.assertEqual(self.day.read_bytes(), before)
        self.assertTrue((out / "history" / "2026-11-09.json").exists() and (out / "repair_report.json").exists())
        for bad in (self.data, self.data / "history", self.root):
            with self.assertRaises(SystemExit):
                self.run_main("--out", str(bad))


if __name__ == "__main__":
    unittest.main()
