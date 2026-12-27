"""Pipeline tests for bmo_fetch.py (Grimes building_data.json)."""
import importlib.util
import json
import sys
import tempfile
import unittest
from datetime import datetime, timezone
from pathlib import Path
from unittest import mock

ROOT = Path(__file__).parents[1]
sys.path.insert(0, str(ROOT))
spec = importlib.util.spec_from_file_location("fetch_pipeline", ROOT / "bmo_fetch.py")
m = importlib.util.module_from_spec(spec)
spec.loader.exec_module(m)

FMT = "%Y-%m-%d %H:%M:%S"
# 2026-10-15 03:30 UTC == 2026-10-14 20:30 Pacific: UTC date != Pacific date
NOW_UTC = datetime(2026, 10, 15, 3, 30, tzinfo=timezone.utc)


class Resp:
    def __init__(self, status=200, text=""):
        self.status_code, self.text = status, text


def power_csv(rows):
    head = "time (US/Pacific)\terror\tkW total (kW)\tActive Power Total (kW)\tkWh del (kWh)"
    return "\n".join([head] + ["%s\t0\t%s\t%s\t%s" % (t, kw, kw, 1000 + i) for i, (t, kw) in enumerate(rows)]) + "\n"


class FakeSession:
    def __init__(self, meters=None, login=None, error=None):
        self.meters, self.login, self.error = meters or {}, login or Resp(200, "<html>ok</html>"), error
        self.calls, self.headers, self.auth = [], {}, None

    def get(self, url, params=None, timeout=None):
        if params is None:
            return self.login
        self.calls.append((url, dict(params), timeout))
        if self.error:
            raise self.error
        mid = params["MB"]
        if mid not in self.meters:
            return Resp(503, "unavailable")
        return Resp(200, self.meters[mid])


class FetchBase(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        d = Path(self.tmp.name)
        for p in (mock.patch.object(m, "OUTPUT_DIR", d),
                  mock.patch.object(m, "OUTPUT_FILE", d / "building_data.json"),
                  mock.patch.object(m, "now_utc", lambda: NOW_UTC)):
            p.start()
            self.addCleanup(p.stop)
        self.d = d
        self.out = d / "building_data.json"

    def run_with(self, session, hours=24):
        with mock.patch("requests.Session", return_value=session):
            return m.run(hours=hours)


class FetchTests(FetchBase):
    def good_meters(self):
        rows = [("2026-10-14 19:45:00", 10), ("2026-10-14 20:00:00", 11), ("2026-10-14 20:15:00", 12)]
        return {"3": power_csv(rows), "76": power_csv(rows), "77": power_csv(rows)}

    def test_request_window_is_pacific_wall_time_with_timeout(self):
        s = FakeSession(self.good_meters())
        self.run_with(s, hours=24)
        _, params, timeout = s.calls[0]
        self.assertEqual(params["DATE_RANGE_ENDTIME"], "2026-10-14+20:30:00")
        self.assertEqual(params["DATE_RANGE_STARTTIME"], "2026-10-13+20:30:00")
        self.assertTrue(timeout)
        self.assertTrue(all(c[2] for c in s.calls))

    def test_stats_today_uses_pacific_date_not_utc(self):
        # (a stamp of 10-15 would lie in the future, which the export-clock guard refuses)
        mixed = power_csv([("2026-10-13 23:45:00", 99), ("2026-10-14 08:00:00", 5), ("2026-10-14 20:00:00", 11)])
        s = FakeSession({"3": mixed, "76": mixed, "77": mixed})
        self.assertEqual(self.run_with(s), 0)
        d = json.loads(self.out.read_text())
        st = d["meters"]["3"]["stats_today"]["kw"]
        self.assertEqual(st["count"], 2)       # 10-14 rows only; the UTC date is 10-15
        self.assertEqual(st["max"], 11)

    def test_get_today_readings_helper(self):
        rows = [{"timestamp": "2026-10-14 08:00:00"}, {"timestamp": "2026-10-15 00:00:00"}]
        self.assertEqual(m.get_today_readings(rows, today="2026-10-14"), rows[:1])

    def test_503_everywhere_does_not_overwrite(self):
        self.out.write_text('{"sentinel": 1}')
        self.assertNotEqual(self.run_with(FakeSession({})), 0)
        self.assertEqual(self.out.read_text(), '{"sentinel": 1}')

    def test_login_outage_does_not_overwrite(self):
        self.out.write_text('{"sentinel": 1}')
        self.assertNotEqual(self.run_with(FakeSession(login=Resp(503, "x"))), 0)
        self.assertEqual(self.out.read_text(), '{"sentinel": 1}')

    def test_timeout_does_not_overwrite_or_raise(self):
        import requests
        self.out.write_text('{"sentinel": 1}')
        self.assertNotEqual(self.run_with(FakeSession(error=requests.Timeout("t"))), 0)
        self.assertEqual(self.out.read_text(), '{"sentinel": 1}')

    def test_empty_csv_is_not_a_zero_reading(self):
        empty = power_csv([])
        self.out.write_text('{"sentinel": 1}')
        self.assertNotEqual(self.run_with(FakeSession({"3": empty, "76": empty, "77": empty})), 0)
        self.assertEqual(self.out.read_text(), '{"sentinel": 1}')

    def test_update_interval_is_observed_spacing(self):
        self.run_with(FakeSession(self.good_meters()))
        self.assertEqual(json.loads(self.out.read_text())["update_interval_min"], 15)

    def test_ambiguous_dst_rows_dropped(self):
        rows = power_csv([("2026-11-01 00:45:00", 1), ("2026-11-01 01:15:00", 2), ("2026-11-01 02:00:00", 3)])
        parsed = m.parse_power_csv(rows, "3")
        self.assertEqual([r["timestamp"] for r in parsed], ["2026-11-01 00:45:00", "2026-11-01 02:00:00"])


if __name__ == "__main__":
    unittest.main()


class ScopeAndClock(FetchBase):
    def summary(self, meters):
        self.assertEqual(self.run_with(FakeSession(meters)), 0)
        return json.loads(self.out.read_text(encoding="utf-8"))

    def test_a_silent_meter_makes_the_total_partial(self):
        row = power_csv([("2026-10-14 20:15:00", 40)])
        full = self.summary({"3": row, "76": row, "77": row})["summary"]
        self.assertEqual((full["scope_complete"], full["meters_missing"], full["total_kw_now"]), (True, [], 120))
        part = self.summary({"76": row, "77": row})["summary"]
        self.assertEqual((part["scope_complete"], part["meters_missing"], part["meters_expected"]), (False, ["3"], ["3", "76", "77"]))

    def test_a_meter_that_stopped_hours_ago_is_not_in_the_present_total(self):
        now, old = power_csv([("2026-10-14 20:15:00", 40)]), power_csv([("2026-10-14 09:00:00", 99)])
        out = self.summary({"3": old, "76": now, "77": now})
        self.assertEqual((out["summary"]["total_kw_now"], out["summary"]["meters_missing"]), (80, ["3"]))
        self.assertEqual(out["meters"]["3"]["latest"]["kw"], 99)   # still shown with its own time

    def test_a_zero_reading_meter_is_reporting(self):
        now, zero = power_csv([("2026-10-14 20:15:00", 40)]), power_csv([("2026-10-14 20:15:00", 0)])
        self.assertTrue(self.summary({"3": zero, "76": now, "77": now})["summary"]["scope_complete"])

    def test_utc_stamps_are_converted_and_unexplained_future_stamps_refused(self):
        utc = power_csv([("2026-10-15 03:00:00", 40), ("2026-10-15 03:15:00", 41)])   # = 20:00, 20:15 Pacific
        out = self.summary({"3": utc, "76": utc, "77": utc})
        self.assertEqual((out["export_clock_offset_h"], out["meters"]["3"]["latest"]["timestamp"]), (7, "2026-10-14 20:15:00"))
        before = self.out.read_text(encoding="utf-8")
        odd = power_csv([("2026-10-15 01:00:00", 40)])
        self.assertEqual(self.run_with(FakeSession({"3": odd, "76": odd, "77": odd})), 4)
        self.assertEqual(self.out.read_text(encoding="utf-8"), before)


class WaterUsage(unittest.TestCase):
    def rows(self, pairs):
        return [{"timestamp": t, "water1_total_cf": a, "water2_total_cf": b} for t, a, b in pairs]

    def test_counter_differences_in_gallons(self):
        u = m.water_usage(self.rows([("2026-10-15 07:00:01", 100, 50), ("2026-10-15 07:15:01", 120, 60),
                                     ("2026-10-15 08:15:01", 130, 60)]), today="2026-10-15")
        self.assertAlmostEqual(u["today_gal"], 40 * 7.481, places=1)
        self.assertEqual([h["t"] for h in u["hourly_gal"]], ["2026-10-15 07:00", "2026-10-15 08:00"])
        self.assertEqual(u["night_gal_today"], 0.0)

    def test_reset_and_missing_rows_are_not_counted(self):
        r = self.rows([("2026-10-15 01:00:01", 100, 50), ("2026-10-15 01:15:01", 90, 50), ("2026-10-15 01:30:01", 100, 50)])
        r.insert(1, {"timestamp": "2026-10-15 01:05:00", "water1_total_cf": None, "water2_total_cf": 50})
        u = m.water_usage(r, today="2026-10-15")
        self.assertAlmostEqual(u["today_gal"], 10 * 7.481, places=1)
        self.assertAlmostEqual(u["night_gal_today"], 10 * 7.481, places=1)

    def test_no_intervals_is_unavailable_not_zero(self):
        u = m.water_usage(self.rows([("2026-10-15 07:00:01", 100, 50)]), today="2026-10-15")
        self.assertIsNone(u["today_gal"])
        self.assertIsNone(u["window_gal"])
