"""Pipeline tests for scripts/build_baseline.py (and the epoch handling in towt_baseline.py)."""
import importlib.util
import json
import tempfile
import unittest
from datetime import datetime, timedelta
from pathlib import Path
from unittest import mock

ROOT = Path(__file__).parents[1]


def load(name, rel):
    spec = importlib.util.spec_from_file_location(name, ROOT / rel)
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


b = load("build_baseline_pipeline", "scripts/build_baseline.py")


REG = {"buildings": {"grimes": {"periods": [{"mac": "M", "valid_from": None, "valid_to": None, "expected": ["3"]}]}},
       "excluded_periods": []}


def snap(kw, ts, spark=None, name="Grimes", **more):
    return {"buildings": {"grimes": {"name": name, "kw": kw, "timestamp": ts, "sparkline": spark or [], **more}}}


def quarter_rows(day, kw_at, hours=range(24)):
    return [["%s %02d:%02d:01" % (day, h, q), kw_at(h, q)] for h in hours for q in (0, 15, 30, 45)]


class BaselineBase(unittest.TestCase):
    NOW = datetime(2026, 10, 14, 4, 0)

    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.data = Path(self.tmp.name) / "data"
        (self.data / "archive").mkdir(parents=True)
        (self.data / "history").mkdir()
        for k, v in dict(DATA=str(self.data),
                         CACHE_PATH=str(self.data / "energy_baseline_cache.json"),
                         OUT_PATH=str(self.data / "energy_baseline.json"),
                         EPOCH=datetime(2026, 1, 1)).items():
            p = mock.patch.object(b, k, v)
            p.start()
            self.addCleanup(p.stop)
        self.registry(REG)
        self.now(self.NOW)

    def now(self, t):
        p = mock.patch.object(b, "pacific_now", lambda: t)
        p.start()
        self.addCleanup(p.stop)

    def registry(self, reg):
        p = mock.patch.object(b.rules, "load_registry", lambda path=None: reg)
        p.start()
        self.addCleanup(p.stop)

    def write(self, rel, obj):
        (self.data / rel).write_text(json.dumps(obj))

    def day(self, date, rows, bid="grimes", **more):
        self.write("history/%s.json" % date, {"date": date, "buildings": {bid: rows}, **more})

    def cache(self):
        return json.loads((self.data / "energy_baseline_cache.json").read_text())

    def out(self):
        return json.loads((self.data / "energy_baseline.json").read_text())

    def series(self, key="series"):
        return {datetime(2026, 1, 1) + timedelta(hours=int(k)): v
                for k, v in (self.cache()[key].get("grimes") or {}).items()}


class HourTests(BaselineBase):
    def test_a_later_run_does_not_shrink_an_hour_to_its_last_sample(self):
        # The defect: at the trailing edge of the 24 h file only the :45 row of an hour is left,
        # and its value replaced the mean of the four rows.
        rows = quarter_rows("2026-10-13", lambda h, q: 10.0 if q < 45 else 90.0)
        self.day("2026-10-13", rows)
        self.write("campus_energy_history.json", {"grimes": [{"ts": t, "kw": k, "t": "x"} for t, k in rows]})
        b.main([])
        self.assertEqual(self.series()[datetime(2026, 10, 13, 5)], 30.0)
        self.write("campus_energy_history.json", {"grimes": [{"ts": t, "kw": k, "t": "x"} for t, k in rows if t >= "2026-10-13 05:45"]})
        b.main([])
        self.assertEqual(self.series()[datetime(2026, 10, 13, 5)], 30.0)

    def test_an_hour_needs_three_of_its_four_slots(self):
        self.write("campus_energy_history.json", {"grimes": [
            {"kw": kw, "ts": "2026-10-14 " + t, "t": "x"} for kw, t in
            ((10.0, "01:00:01"), (20.0, "01:15:01"), (30.0, "01:30:01"), (8.0, "02:00:01"), (8.0, "02:07:55"), (8.0, "02:15:01"))]})
        self.write("campus_energy.json", snap(8.0, "2026-10-14 02:15:01", spark=[999] * 24))
        b.main([])
        self.assertEqual(self.series(), {datetime(2026, 10, 14, 1): 20.0})      # neither the sparkline nor one reading is an hour

    def test_partial_duplicate_of_a_slot_does_not_enter_the_mean(self):
        self.day("2026-10-13", [["2026-10-13 14:00:00", 53.3], ["2026-10-13 14:00:01", 169.3], ["2026-10-13 14:15:01", 170.0],
                                ["2026-10-13 14:30:01", 171.0], ["2026-10-13 14:45:01", 169.7]])
        b.main([])
        self.assertEqual(self.series(), {datetime(2026, 10, 13, 14): 170.0})

    def test_dst_ambiguous_hour_is_unknown(self):
        self.now(datetime(2026, 11, 2))
        self.day("2026-11-01", quarter_rows("2026-11-01", lambda h, q: 10.0, range(4)))
        b.main([])
        self.assertEqual([t.hour for t in self.series()], [0, 2, 3])


class CacheTests(BaselineBase):
    def test_poisoned_v2_hours_are_recomputed_and_older_ones_set_apart(self):
        self.day("2026-10-13", quarter_rows("2026-10-13", lambda h, q: 10.0 if q < 45 else 90.0))
        inside, before = b.hour_index(datetime(2026, 10, 13, 5)), b.hour_index(datetime(2026, 10, 1, 9))
        self.write("energy_baseline_cache.json", {"version": 2, "epoch": "2026-01-01",
                                                  "series": {"grimes": {str(inside): 90.0, str(before): 55.0}}})
        for _ in range(2):                                      # and they survive the next run
            b.main([])
            self.assertEqual(self.cache()["version"], b.CACHE_VERSION)
            self.assertEqual(self.series()[datetime(2026, 10, 13, 5)], 30.0)
            self.assertNotIn(datetime(2026, 10, 1, 9), self.series())
            self.assertEqual(self.series("prehistory"), {datetime(2026, 10, 1, 9): 55.0})
        self.assertIn("not used", self.cache()["_doc"])

    def test_v1_values_are_not_kept(self):
        self.write("archive/2026-10-12.json", snap(50.0, "2026-10-12 09:00:00", spark=[777] * 24))
        self.write("archive/buildings_2026-10-13.json", {"meters": {}})
        self.write("energy_baseline_cache.json", {"series": {"grimes": {"6000": 777.0}}})      # phase-shifted sparklines
        b.main([])
        self.assertEqual((self.series(), self.series("prehistory")), ({}, {datetime(2026, 10, 12, 9): 50.0}))

    def test_epoch_derived_from_data_for_fresh_cache_and_kept_afterwards(self):
        self.now(datetime(2027, 3, 1))
        self.day("2027-02-10", quarter_rows("2027-02-10", lambda h, q: 40.0, [3]))
        b.main([])
        self.assertEqual((self.cache()["epoch"], list(self.cache()["series"]["grimes"])), ("2027-01-01", [str(40 * 24 + 3)]))
        self.write("energy_baseline_cache.json", {"version": b.CACHE_VERSION, "epoch": "2026-01-01", "series": {}})
        b.main([])
        self.assertEqual(self.cache()["epoch"], "2026-01-01")


class ScopeTests(BaselineBase):
    def test_hours_of_another_logger_are_left_out(self):
        reg = json.loads(json.dumps(REG))
        reg["buildings"]["grimes"]["periods"][0]["valid_from"] = "2026-10-13 12:00:00"
        self.registry(reg)
        self.day("2026-10-13", quarter_rows("2026-10-13", lambda h, q: 500.0 if h < 12 else 50.0))
        b.main([])
        self.assertEqual((min(self.series()).hour, set(self.series().values())), (12, {50.0}))

    def test_a_submeter_gets_no_building_baseline_and_a_reason(self):
        reg = json.loads(json.dumps(REG))
        reg["buildings"]["grimes"]["periods"][0].update(whole_building="no", scope_note="a submeter")
        self.registry(reg)
        for n in range(3):
            self.day("2026-10-1%d" % n, quarter_rows("2026-10-1%d" % n, lambda h, q: 50.0))
        b.main([])
        self.assertEqual((self.out()["buildings"], self.out()["excluded"]), ({}, {"grimes": "part of the building only: a submeter"}))


class OutputTests(BaselineBase):
    NOW = datetime(2026, 12, 23, 12, 0)

    def seed(self, days=40, last=lambda h: 1.0, until=datetime(2026, 12, 23)):
        """Ordinary days at 50/100 kW; `last` scales the final 14 days."""
        for n in range(days):
            d = until - timedelta(days=days - 1 - n)
            f = last if n >= days - 14 else (lambda h: 1.0)
            self.day(d.strftime("%Y-%m-%d"), quarter_rows(d.strftime("%Y-%m-%d"), lambda h, q: (100.0 if 8 <= h < 18 else 50.0) * f(h)))

    def test_validation_is_out_of_sample(self):
        self.seed()
        b.main([])
        v = self.out()["buildings"]["grimes"]["validation"]
        self.assertEqual((v["ok"], v["cvrmse_oos"], v["test_from"]), (True, 0.0, "2026-12-10"))
        self.seed(last=lambda h: 1.5)                            # the building changed: in-sample error would hide it
        b.main([])
        v = self.out()["buildings"]["grimes"]["validation"]
        self.assertEqual(v["ok"], False)
        self.assertAlmostEqual(v["nmbe_oos"], 1 / 3, places=3)

    def test_too_little_data_is_not_a_pass(self):
        self.seed(days=20)
        b.main([])
        self.assertIsNone(self.out()["buildings"]["grimes"]["validation"]["ok"])

    def test_holidays_do_not_train_the_baseline_and_are_never_anomalies(self):
        self.now(datetime(2026, 12, 28, 10, 0))
        self.seed(days=45, last=lambda h: 1.0, until=datetime(2026, 12, 28))
        for d in ("2026-12-24", "2026-12-25", "2026-12-28"):
            self.day(d, quarter_rows(d, lambda h, q: 900.0, range(10)))
        self.write("campus_energy.json", snap(900.0, "2026-12-28 09:45:01"))
        b.main([])
        o = self.out()
        g = o["buildings"]["grimes"]
        self.assertEqual(max(g["baseline168"]), 100.0)
        self.assertEqual((g["current"]["anomaly"], g["current"]["special_day"], g["events"]), (False, "Year-end closure", []))
        self.assertEqual(o["special_days"]["2026-11-26"], "Thanksgiving Day")

    def test_recent24_is_last_24_hours(self):
        self.seed()
        b.main([])
        rec = self.out()["buildings"]["grimes"]["recent24"]
        self.assertEqual((len(rec), rec[-1]["ts"]), (24, "2026-12-23 23:00"))

    def test_stale_or_partial_current_reading_is_not_flagged(self):
        self.seed()
        self.write("campus_energy.json", snap(5000.0, "2026-12-22 09:00:00"))
        b.main([])
        cur = self.out()["buildings"]["grimes"]["current"]
        self.assertEqual((cur["anomaly"], cur["stale"]), (False, True))
        self.write("campus_energy.json", snap(5.0, "2026-12-23 11:45:00", partial=True))
        b.main([])
        self.assertIsNone(self.out()["buildings"]["grimes"]["current"]["z"])


class TowtEpochTests(unittest.TestCase):
    def test_towt_reads_epoch_from_cache_not_hardcoded(self):
        try:
            import numpy  # noqa: F401
        except ImportError:
            self.skipTest("numpy unavailable")
        t = load("towt_pipeline", "scripts/towt_baseline.py")
        self.assertEqual(t.epoch_from({"epoch": "2027-01-01"}), datetime(2027, 1, 1))
        self.assertEqual(t.epoch_from({}), datetime(2026, 1, 1))      # legacy caches

    def test_use_towt_is_decided_on_held_out_days(self):
        try:
            import numpy  # noqa: F401
        except ImportError:
            self.skipTest("numpy unavailable")
        t = load("towt_pipeline2", "scripts/towt_baseline.py")
        start = t.hour_index(datetime(2026, 10, 14))
        temps = {str(i): 12 + 5 * ((i % 24) / 24) for i in range(start, start + 70 * 24)}
        steady = {i: 80.0 + 20 * (8 <= i % 24 < 18) for i in range(start, start + 60 * 24)}
        shifted = {i: v * (1.5 if i >= start + 46 * 24 else 1) for i, v in steady.items()}
        good, bad = t.validate(steady, temps), t.validate(shifted, temps)
        self.assertLess(abs(t.fit_building(shifted, temps)["nmbe"]), 0.001)      # in sample: always about zero
        self.assertEqual((t.passes(good), t.passes(bad)), (True, False))
        self.assertGreater(bad["nmbe_oos"], 0.2)
        self.assertFalse(t.passes(t.validate({i: v for i, v in steady.items() if i < start + 20 * 24}, temps)))


if __name__ == "__main__":
    unittest.main()
