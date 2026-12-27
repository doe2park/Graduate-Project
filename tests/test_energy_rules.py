"""Shared reading rules, the meter registry and the git-history evidence behind it."""
import json
import re
import sys
import unittest
from datetime import date, datetime
from pathlib import Path

ROOT = Path(__file__).parents[1]
sys.path.insert(0, str(ROOT / "scripts"))
import energy_rules as r  # noqa: E402
import history_evidence as h  # noqa: E402
from build_meter_registry import literal_buildings  # noqa: E402

REG = json.loads((ROOT / "data" / "meter_registry.json").read_text(encoding="utf-8"))


class Slots(unittest.TestCase):
    def test_partial_and_complete_sum_a_second_apart_count_once_as_the_complete_one(self):
        # data/history/2026-11-09.json, Grimes
        rows, n = r.collapse_slots([("2026-11-09 14:00:00", 53.3), ("2026-11-09 14:00:01", 169.3)])
        self.assertEqual([kw for _, _, kw in rows], [169.3])
        self.assertEqual(n, {"pairs": 1, "extra": 0})

    def test_the_row_on_the_mark_wins_over_an_extra_logger_row(self):
        rows, n = r.collapse_slots([("2026-12-01 07:00:01", 40.0), ("2026-12-01 07:07:55", 90.0), ("2026-12-01 07:14:59", 41.0)])
        self.assertEqual([(s.strftime("%H:%M"), kw) for s, _, kw in rows], [("07:00", 40.0), ("07:15", 41.0)])
        self.assertEqual(n["extra"], 1)

    def test_unknown_values_and_the_fold_hour_are_dropped(self):
        self.assertEqual(r.collapse_slots([("2026-11-01 01:15:00", 5.0), ("bad", 5.0), ("2026-12-01 01:00:00", None),
                                           ("2026-12-01 01:15:00", True), ("2026-12-01 01:30:00", float("nan"))])[0], [])


    def test_a_sum_never_mixes_two_readings_of_a_slot(self):
        # Grimes 2026-10-16: meter 3 at 18:15:00 and 18:24:21, the others only at 18:24:22
        def rows(*x):
            return [(r.parse_pt(t), t, v) for t, v in x]
        d = "2026-10-16 18:"
        got = r.sum_slots({"3": rows((d + "15:00", 61.9), (d + "24:21", 39.1)), "76": rows((d + "24:22", 44.0)),
                           "77": rows((d + "24:22", 26.0), (d + "30:01", 28.0))}, ["3", "76", "77"])
        self.assertEqual([(ts[11:], kw, m) for _, ts, kw, m in got],
                         [("18:24:22", 109.1, ["3", "76", "77"]), ("18:30:01", 28.0, ["77"])])


class Registry(unittest.TestCase):
    def test_current_periods_match_the_live_mapping(self):
        live = {b["id"]: b for b in literal_buildings(ROOT / "bmo_fetch_campus.py")}
        self.assertEqual(set(live), set(REG["buildings"]))
        for bid, b in live.items():
            p = r.current_period(REG, bid, b["mac"])
            self.assertIsNotNone(p, bid)
            self.assertTrue(p["expected"] and set(p["expected"]) <= set(b["meters"]), bid)
            for q in REG["buildings"][bid]["periods"]:
                self.assertTrue(q["evidence"] and isinstance(q["verified"], bool), bid)

    def test_rows_of_the_old_logger_are_refused(self):
        # Hesse was read from Hildebrand's logger until 2026-10-23.
        self.assertEqual([p["mac"] for p in REG["buildings"]["hesse"]["periods"]], ["001EC600077D", "001EC6001CE7"])
        self.assertIn("logger", r.excluded(REG, "hesse", datetime(2026, 10, 20, 12)))
        self.assertIsNone(r.excluded(REG, "hesse", datetime(2026, 10, 25, 12)))
        self.assertIsNone(r.excluded(REG, "grimes", datetime(2026, 10, 20, 12)))      # same logger throughout

    def test_the_utc_period_is_refused_unless_the_file_was_repaired(self):
        t = datetime(2026, 11, 6, 12)
        self.assertIn("UTC", r.excluded(REG, "grimes", t))
        self.assertIsNone(r.excluded(REG, "grimes", t, repaired=True))

    def test_an_open_excluded_period_ends_when_only_complete_sums_are_stored(self):
        t = datetime(2027, 1, 5)
        self.assertTrue(r.excluded(REG, "latimer", t))
        self.assertIsNone(r.excluded(REG, "latimer", t, complete_from=datetime(2027, 1, 2)))

    def test_candidates_are_unverified_and_not_live(self):
        self.assertTrue(REG["candidates"])
        self.assertTrue(all(c["verified"] is False for c in REG["candidates"]))

    def test_scope(self):
        s = r.scope(REG, "hmm", "001EC6000450", ["3", "76", "77"], ["76", "77"])      # the logger has no meter 3
        self.assertTrue(s["scope_complete"])
        self.assertFalse(r.scope(REG, "grimes", "001EC6000C5A", ["3", "76", "77"], ["76", "77"])["scope_complete"])
        n = r.scope(REG, "northgate", "001EC6070132", ["3", "76", "77"], ["3"])
        self.assertEqual((n["meters_missing"], n["scope_complete"]), ([], False))
        self.assertIn("Submeter", n["scope_note"])
        self.assertEqual(r.scope({}, "x", "m", ["1", "2"], ["1"])["meters_missing"], ["2"])       # no registry: as configured


class Clock(unittest.TestCase):
    def test_offset(self):
        now = datetime(2026, 11, 4, 7, 20)
        self.assertEqual(r.export_clock_offset(datetime(2026, 11, 4, 7, 15), now), 0)
        self.assertEqual(r.export_clock_offset(datetime(2026, 11, 4, 1, 0), now), 0)               # old is not wrong
        self.assertEqual(r.export_clock_offset(datetime(2026, 11, 4, 15, 15), now), 8)
        self.assertIsNone(r.export_clock_offset(datetime(2026, 11, 4, 10, 15), now))
        self.assertEqual(r.utc_stamp_to_pt("2026-11-04 15:15:00"), "2026-11-04 07:15:00")
        self.assertEqual(r.utc_stamp_to_pt("2026-10-14 10:00:01"), "2026-10-14 03:00:01")


class Calendar(unittest.TestCase):
    def test_published_2026_dates(self):
        # https://hr.berkeley.edu/node/4309 and /node/7627
        for d in ((1, 19), (2, 16), (3, 27), (5, 25), (6, 19), (7, 3), (9, 7), (11, 11), (11, 26), (11, 27), (12, 24), (12, 25), (12, 28), (12, 31)):
            self.assertIsNotNone(r.special_day(date(2026, *d)), d)
        for d in ((12, 23), (11, 25), (7, 6), (10, 12)):
            self.assertIsNone(r.special_day(date(2026, *d)), d)
        self.assertIsNotNone(r.special_day(date(2027, 1, 1)))


class Evidence(unittest.TestCase):
    def test_partial_wrong_clock_and_other_logger_writes_are_told_apart(self):
        ev = {"runs": [], "clock_errors": {"2": 8}, "writes": {"grimes": {
            "2026-11-04 07:15:00": [[100.0, "3+76+77", "M", 1], [30.0, "76+77", "M", 3]],
            "2026-11-04 15:30:00": [[90.0, "3+76+77", "M", 2]],
            "2026-11-09 14:00:00": [[53.3, "76+77", "M", 4]],
            "2026-11-09 15:00:00": [[9.0, "3+76+77", "OLD", 5]]}}}
        got = h.building_rows(ev, "grimes", "M", ["3", "76", "77"])
        self.assertEqual(got["complete"], {"2026-11-04 07:15:00": 100.0, "2026-11-04 07:30:00": 90.0})
        self.assertEqual(got["partial"]["2026-11-09 14:00:00"], (53.3, "76+77"))
        self.assertEqual(got["other"], 1)


if __name__ == "__main__":
    unittest.main()
