"""Pipeline tests for bmo_fetch_campus.py: backfill, Pacific window, outage safety."""
import importlib.util
import json
import shutil
import tempfile
import unittest
from datetime import datetime, timedelta, timezone
from pathlib import Path
from unittest import mock

ROOT = Path(__file__).parents[1]
spec = importlib.util.spec_from_file_location("campus_pipeline", ROOT / "bmo_fetch_campus.py")
m = importlib.util.module_from_spec(spec)
spec.loader.exec_module(m)

FMT = "%Y-%m-%d %H:%M:%S"
BLDG = {"id": "grimes", "name": "Grimes", "mac": "AAA", "db": "DB", "meters": ["3", "76"]}


class Resp:
    def __init__(self, status=200, text=""):
        self.status_code, self.text = status, text


def csv_text(rows, col="kW total (kW)"):
    out = ["time (US/Pacific)\terror\t" + col]
    out += ["%s\t0\t%s" % (ts, kw) for ts, kw in rows]
    return "\n".join(out) + "\n"


class FakeSession:
    """Serves per-meter rows filtered by the requested [start, end] window."""

    def __init__(self, meters, login=None):
        self.meters = meters          # "AAA_3" -> [(ts, kw)]
        self.login = login or Resp(200, "<html>members</html>")
        self.calls = []
        self.auth = None
        self.headers = {}

    def get(self, url, params=None, timeout=None):
        if params is None:
            return self.login
        self.calls.append((url, dict(params), timeout))
        key = url.rsplit("/", 1)[1][:-4]
        if key not in self.meters:
            return Resp(404, "<html>nope</html>")
        s = datetime.strptime(params["DATE_RANGE_STARTTIME"].replace("+", " "), FMT)
        e = datetime.strptime(params["DATE_RANGE_ENDTIME"].replace("+", " "), FMT)
        rows = [(t, v) for t, v in self.meters[key]
                if s <= datetime.strptime(t, FMT) <= e]
        return Resp(200, csv_text(rows))


NOW_UTC = datetime(2026, 10, 14, 10, 7, tzinfo=timezone.utc)  # = 03:07 Pacific (PDT)


class CampusBase(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        d = Path(self.tmp.name) / "data"
        patches = [
            mock.patch.object(m, "OUTPUT_DIR", d),
            mock.patch.object(m, "OUTPUT_FILE", d / "campus_energy.json"),
            mock.patch.object(m, "HISTORY_FILE", d / "campus_energy_history.json"),
            mock.patch.object(m, "BUILDINGS", [BLDG]),
            mock.patch.object(m, "FLOW_METERS", {}),
            mock.patch.object(m, "now_utc", lambda: NOW_UTC),
        ]
        for p in patches:
            p.start()
            self.addCleanup(p.stop)
        self.d = d
        d.mkdir()

    def run_with(self, session):
        with mock.patch.object(m, "create_session", return_value=session):
            return m.run()

    def day_file(self, date, buildings, **extra):
        (self.d / "history").mkdir(exist_ok=True)
        (self.d / "history" / (date + ".json")).write_text(json.dumps(
            {"date": date, "timezone": "America/Los_Angeles", "buildings": buildings, **extra}))

    def out(self):
        return json.loads((self.d / "campus_energy.json").read_text())

    def hist(self):
        return json.loads((self.d / "campus_energy_history.json").read_text())


def two_meter_rows(times, a=10.0, b=5.0):
    return {"AAA_3": [(t, a) for t in times], "AAA_76": [(t, b) for t in times]}


class BackfillTests(CampusBase):
    def test_first_run_requests_two_hours_in_pacific_wall_time(self):
        s = FakeSession(two_meter_rows(["2026-10-14 03:00:00"]))
        self.assertEqual(self.run_with(s), 0)
        p = s.calls[0][1]
        self.assertEqual(p["DATE_RANGE_ENDTIME"], "2026-10-14+03:07:00")
        self.assertEqual(p["DATE_RANGE_STARTTIME"], "2026-10-14+01:07:00")
        self.assertEqual(p["EXPORTTIMEZONE"], "US/Pacific")

    def test_window_starts_at_last_stored_timestamp(self):
        (self.d / "campus_energy_history.json").write_text(json.dumps(
            {"grimes": [{"kw": 15.0, "ts": "2026-10-14 00:30:01", "t": "07:31"}]}))
        s = FakeSession(two_meter_rows(["2026-10-14 03:00:00"]))
        self.run_with(s)
        self.assertEqual(s.calls[0][1]["DATE_RANGE_STARTTIME"], "2026-10-14+00:30:01")

    def test_an_outage_of_days_is_filled_in_requests_of_at_most_24h(self):
        # MAX_WINDOW_H was 24: after a three-day outage two days were lost for good.
        (self.d / "campus_energy_history.json").write_text(json.dumps(
            {"grimes": [{"kw": 15.0, "ts": "2026-10-11 00:30:00", "t": "07:31"}]}))
        times = ["2026-10-%02d %02d:%02d:00" % (d, h, mi) for d in (11, 12, 13) for h in range(24) for mi in (0, 15, 30, 45)]
        times = [t for t in times if t > "2026-10-11 00:30:00"] + ["2026-10-14 03:00:00"]
        s = FakeSession(two_meter_rows(times))
        self.assertEqual(self.run_with(s), 0)
        for _, p, _ in s.calls:
            a, b = (datetime.strptime(p[k].replace("+", " "), FMT) for k in ("DATE_RANGE_STARTTIME", "DATE_RANGE_ENDTIME"))
            self.assertLessEqual((b - a).total_seconds(), 24 * 3600)
        got = [r[0] for d in ("11", "12", "13", "14")
               for r in json.loads((self.d / "history" / ("2026-10-%s.json" % d)).read_text())["buildings"]["grimes"]]
        self.assertEqual(got, times)                                    # older than the 24 h file, still filed
        self.assertTrue(all(e["ts"] >= "2026-10-13 03:07" for e in self.hist()["grimes"]))

    def test_catch_up_is_bounded_to_seven_days(self):
        self.day_file("2026-10-05", {"grimes": [["2026-10-05 00:30:00", 15.0]]})
        s = FakeSession(two_meter_rows(["2026-10-14 03:00:00"]))
        self.run_with(s)
        self.assertEqual(min(p["DATE_RANGE_STARTTIME"] for _, p, _ in s.calls), "2026-10-07+03:07:00")

    def test_a_silent_meter_does_not_cost_a_week_of_requests_per_run(self):
        self.day_file("2026-10-10", {"grimes": [["2026-10-10 00:30:00", 15.0]]})
        s = FakeSession({"AAA_3": [("2026-10-14 03:00:00", 10.0)], "AAA_76": []})
        self.run_with(s)
        self.assertEqual(len(s.calls), 2)

    def test_a_failed_older_request_leaves_the_gap_open_for_the_next_run(self):
        self.day_file("2026-10-12", {"grimes": [["2026-10-12 00:30:00", 15.0]]})
        times = ["2026-10-12 12:00:00", "2026-10-14 03:00:00"]

        class Flaky(FakeSession):
            def get(self, url, params=None, timeout=None):
                if params and params["DATE_RANGE_STARTTIME"].startswith("2026-10-12"):
                    return Resp(504, "")
                return super().get(url, params, timeout)
        self.assertEqual(self.run_with(Flaky(two_meter_rows(times))), 0)
        self.assertEqual(json.loads((self.d / "campus_energy.json").read_text())["buildings"]["grimes"]["kw"], 15.0)
        self.assertNotIn("grimes", self.hist())                          # storing 03:00 would close the gap
        self.run_with(FakeSession(two_meter_rows(times)))
        self.assertEqual([r[0] for r in json.loads((self.d / "history" / "2026-10-12.json").read_text())["buildings"]["grimes"]],
                         ["2026-10-12 00:30:00", "2026-10-12 12:00:00"])

    def test_older_ranges_come_back_in_time_order(self):
        # the caller reads the last row as the newest: the export's clock is judged by it (2026-12-28)
        now = datetime(2026, 10, 14, 3, 7)
        rows = [((now - timedelta(hours=h)).strftime(FMT), 5.0) for h in range(60, -1, -1)]
        got, gap = m.fetch_building_rows(FakeSession({"AAA_3": rows, "AAA_76": rows}), BLDG, ["3", "76"], now - timedelta(hours=60), now)
        self.assertIsNone(gap)
        for r in got.values():
            self.assertEqual([x[0] for x in r], sorted(x[0] for x in r))
            self.assertEqual(r[-1][0], now)

    def test_a_long_catch_up_is_spread_over_runs(self):
        # 37 buildings x 7 days of requests do not fit into one 15-minute workflow run.
        self.day_file("2026-10-11", {"grimes": [["2026-10-11 00:30:00", 15.0]]})
        times = ["2026-10-11 12:00:00", "2026-10-12 12:00:00", "2026-10-14 03:00:00"]
        with mock.patch.object(m, "CATCH_UP_S", -1):
            self.assertEqual(self.run_with(FakeSession(two_meter_rows(times))), 0)
        self.assertEqual(json.loads((self.d / "campus_energy.json").read_text())["buildings"]["grimes"]["kw"], 15.0)
        self.assertNotIn("grimes", self.hist())                          # the present is shown, the gap stays open
        self.run_with(FakeSession(two_meter_rows(times)))
        got = [r[0] for d in ("11", "12", "14") for r in json.loads((self.d / "history" / ("2026-10-%s.json" % d)).read_text())["buildings"]["grimes"]]
        self.assertEqual(got, ["2026-10-11 00:30:00"] + times)

    def test_all_interval_rows_merged_without_duplicates(self):
        times = ["2026-10-14 02:00:00", "2026-10-14 02:15:00", "2026-10-14 02:30:00",
                 "2026-10-14 02:45:00", "2026-10-14 03:00:00"]
        (self.d / "campus_energy_history.json").write_text(json.dumps(
            {"grimes": [{"kw": 15.0, "ts": "2026-10-14 02:00:00", "t": "09:01"}]}))
        s = FakeSession(two_meter_rows(times))
        self.run_with(s)
        h = self.hist()["grimes"]
        self.assertEqual([e["ts"] for e in h], times)
        self.assertEqual(h[-1]["kw"], 15.0)
        self.assertEqual(set(h[0]), {"kw", "ts", "t"})        # schema preserved
        # rerun is idempotent
        self.run_with(FakeSession(two_meter_rows(times)))
        self.assertEqual([e["ts"] for e in self.hist()["grimes"]], times)

    def test_history_is_time_windowed_not_count_capped(self):
        old = {"kw": 1.0, "ts": "2026-10-13 02:00:00", "t": "x"}     # 25 h old
        keep = {"kw": 2.0, "ts": "2026-10-13 04:00:00", "t": "x"}    # 23 h old
        (self.d / "campus_energy_history.json").write_text(json.dumps({"grimes": [old, keep]}))
        s = FakeSession(two_meter_rows(["2026-10-14 03:00:00"]))
        self.run_with(s)
        ts = [e["ts"] for e in self.hist()["grimes"]]
        self.assertNotIn(old["ts"], ts)
        self.assertIn(keep["ts"], ts)
        shutil.rmtree(self.d / "history")
        times = ["2026-10-13 %02d:%02d:00" % (h, mi) for h in range(4, 24) for mi in (0, 15, 30, 45)]
        (self.d / "campus_energy_history.json").write_text(json.dumps(
            {"grimes": [{"kw": 1.0, "ts": "2026-10-13 03:10:00", "t": "x"}]}))
        self.run_with(FakeSession(two_meter_rows(times + ["2026-10-14 03:00:00"])))
        self.assertEqual(len(self.hist()["grimes"]), 1 + 80 + 1)  # every slot, no MAX_HISTORY cap
        self.assertFalse(hasattr(m, "MAX_HISTORY"))

    def test_incomplete_slot_is_not_stored_as_partial_sum(self):
        rows = two_meter_rows(["2026-10-14 02:45:00"])
        rows["AAA_3"].append(("2026-10-14 03:00:00", 10.0))   # meter 76 lags this slot
        self.run_with(FakeSession(rows))
        h = self.hist()["grimes"]
        self.assertEqual([e["ts"] for e in h], ["2026-10-14 02:45:00"])
        self.assertEqual(h[0]["kw"], 15.0)

    def test_a_run_missing_one_meter_is_flagged_and_not_stored(self):
        self.assertEqual(self.run_with(FakeSession(two_meter_rows(["2026-10-14 02:45:00"]))), 0)
        self.assertEqual(self.run_with(FakeSession({"AAA_3": [("2026-10-14 03:00:00", 10.0)]})), 0)   # meter 76 silent
        self.assertEqual([(e["ts"], e["kw"]) for e in self.hist()["grimes"]], [("2026-10-14 02:45:00", 15.0)])
        g = json.loads((self.d / "campus_energy.json").read_text())["buildings"]["grimes"]
        self.assertEqual((g["partial"], g["partial_runs"], g["meters_last_complete"], g["kw"], g["anomaly"]), (True, 1, ["3", "76"], 10.0, None))
        self.assertEqual(self.run_with(FakeSession(two_meter_rows(["2026-10-14 03:00:00"]))), 0)       # both back
        self.assertEqual([e["kw"] for e in self.hist()["grimes"]], [15.0, 15.0])
        self.assertFalse(json.loads((self.d / "campus_energy.json").read_text())["buildings"]["grimes"]["partial"])

    def test_surviving_meters_never_become_the_building(self):
        # After PARTIAL_GRACE_RUNS (4) the remaining meters used to be stored as the building's demand.
        self.run_with(FakeSession(two_meter_rows(["2026-10-14 02:45:00"])))
        for n in range(1, 8):
            self.assertEqual(self.run_with(FakeSession({"AAA_3": [("2026-10-14 03:00:00", 10.0)], "AAA_76": []})), 0)
            g = self.out()["buildings"]["grimes"]
            self.assertEqual((g["partial"], g["partial_runs"], g["kw"]), (True, n, 10.0))
        self.assertEqual((g["meters_expected"], g["meters_reporting"], g["meters_missing"], g["scope_complete"]),
                         (["3", "76"], ["3"], ["76"], False))
        self.assertEqual([e["kw"] for e in self.hist()["grimes"]], [15.0])
        day = json.loads((self.d / "history" / "2026-10-14.json").read_text())
        self.assertEqual(day["buildings"]["grimes"], [["2026-10-14 02:45:00", 15.0]])
        self.assertEqual(day["partial"]["grimes"], [["2026-10-14 03:00:00", 10.0, "3"]])
        self.run_with(FakeSession(two_meter_rows(["2026-10-14 03:00:00"])))                   # the meter answers again
        day = json.loads((self.d / "history" / "2026-10-14.json").read_text())
        self.assertEqual(day["buildings"]["grimes"][-1], ["2026-10-14 03:00:00", 15.0])
        self.assertNotIn("partial", day)

    def test_incomplete_buildings_stay_out_of_the_campus_total(self):
        other = {"id": "x", "name": "X", "mac": "BBB", "db": "DB", "meters": ["1", "2"]}
        rows = two_meter_rows(["2026-10-14 03:00:00"])
        rows["BBB_1"] = [("2026-10-14 03:00:00", 40.0)]
        with mock.patch.object(m, "BUILDINGS", [BLDG, other]):
            self.run_with(FakeSession(rows))
        o = self.out()
        self.assertEqual((o["total_kw"], o["total_kw_all_readings"], o["buildings_online"], o["buildings_in_total"], o["buildings_incomplete"]),
                         (15.0, 55.0, 2, 1, ["x"]))
        reading = json.loads((self.d / "daily" / "2026-10-14.json").read_text())["readings"][-1]
        self.assertEqual((reading["total_kw"], reading["buildings"], reading["incomplete"]), (15.0, {"grimes": 15.0}, {"x": 40.0}))

    def test_a_meter_that_is_only_part_of_the_building_is_not_a_building_total(self):
        reg = {"buildings": {"grimes": {"periods": [{"mac": "AAA", "valid_to": None, "expected": ["3", "76"],
                                                       "whole_building": "no", "scope_note": "submeter"}]}}}
        with mock.patch.object(m.rules, "load_registry", lambda: reg):
            self.run_with(FakeSession(two_meter_rows(["2026-10-14 03:00:00"])))
        g = self.out()["buildings"]["grimes"]
        self.assertEqual((g["partial"], g["scope_complete"], g["scope_note"], self.out()["total_kw"]), (False, False, "submeter", 0))
        self.assertEqual(len(self.hist()["grimes"]), 1)                   # a valid series of that meter, kept

    def test_configured_ids_the_logger_does_not_have_are_not_missing(self):
        reg = {"buildings": {"grimes": {"periods": [{"mac": "AAA", "valid_to": None, "expected": ["76"]}]}}}
        with mock.patch.object(m.rules, "load_registry", lambda: reg):
            self.run_with(FakeSession({"AAA_76": [("2026-10-14 03:00:00", 5.0)]}))
        g = self.out()["buildings"]["grimes"]
        self.assertEqual((g["partial"], g["scope_complete"], g["meters_configured"]), (False, True, ["3", "76"]))

    def test_a_long_flat_zero_is_suspect_not_online(self):
        def zero(times):
            return FakeSession(two_meter_rows(times, 0.0, 0.0))
        self.run_with(zero(["2026-10-14 02:00:00", "2026-10-14 03:00:00"]))
        g = self.out()["buildings"]["grimes"]
        self.assertEqual((g["status"], g["suspect"], g["zero_since"]), ("online", None, "2026-10-14 02:00:00"))   # 1 h may be real
        with mock.patch.object(m, "now_utc", lambda: datetime(2026, 10, 14, 15, 32, tzinfo=timezone.utc)):
            self.run_with(zero(["2026-10-14 08:00:00", "2026-10-14 08:30:00"]))
        g = self.out()["buildings"]["grimes"]
        self.assertEqual((g["kw"], g["status"], g["suspect"]), (0.0, "suspect", {"type": "flat_zero", "since": "2026-10-14 02:00:00"}))
        self.assertEqual(self.out()["buildings_in_total"], 0)

    def test_two_rows_in_one_slot_are_stored_once(self):
        # Loggers add rows between marks (07:07:55), and stored files held 14:00:00 next to 14:00:01.
        self.day_file("2026-10-14", {"grimes": [["2026-10-14 02:00:00", 5.0], ["2026-10-14 02:00:01", 15.0]]})
        self.run_with(FakeSession(two_meter_rows(["2026-10-14 02:00:01", "2026-10-14 02:07:55", "2026-10-14 02:15:00"])))
        day = json.loads((self.d / "history" / "2026-10-14.json").read_text())["buildings"]["grimes"]
        self.assertEqual(day, [["2026-10-14 02:00:01", 15.0], ["2026-10-14 02:15:00", 15.0]])

    def test_an_export_in_utc_is_converted_and_other_future_stamps_are_refused(self):
        # 2026-11-04 to 11-08: BMO ignored EXPORTTIMEZONE; rows were stored 7-8 h late and blocked the true ones.
        class Utc(FakeSession):
            def get(self, url, params=None, timeout=None):
                r = super().get(url, None if params is None else params, timeout)
                if params:
                    r.text = r.text.replace("2026-10-14 02:45:00", "2026-10-14 09:45:00").replace("2026-10-14 03:00:00", "2026-10-14 10:00:00")
                return r
        self.assertEqual(self.run_with(Utc(two_meter_rows(["2026-10-14 02:45:00", "2026-10-14 03:00:00"]))), 0)
        self.assertEqual([e["ts"] for e in self.hist()["grimes"]], ["2026-10-14 02:45:00", "2026-10-14 03:00:00"])
        self.assertEqual((self.out()["export_clock_offset_h"], self.out()["buildings"]["grimes"]["timestamp"]), (7, "2026-10-14 03:00:00"))
        before = (self.d / "campus_energy.json").read_bytes()

        class Odd(FakeSession):
            def get(self, url, params=None, timeout=None):
                r = super().get(url, params, timeout)
                if params:
                    r.text = r.text.replace("2026-10-14 03:00:00", "2026-10-14 05:00:00")
                return r
        self.assertNotEqual(self.run_with(Odd(two_meter_rows(["2026-10-14 03:00:00"]))), 0)
        self.assertEqual((self.d / "campus_energy.json").read_bytes(), before)

    def test_one_logger_with_a_fast_clock_does_not_stop_the_campus(self):
        def b(i):
            return {"id": "b%d" % i, "name": "B%d" % i, "mac": "M%d" % i, "db": "DB", "meters": ["1"]}
        rows = {"M%d_1" % i: [("2026-10-14 03:00:00", 9.0)] for i in range(3)}

        class Fast(FakeSession):
            def get(self, url, params=None, timeout=None):
                r = super().get(url, params, timeout)
                if params and "M2_" in url:
                    r.text = r.text.replace("03:00:00", "06:00:00")
                return r
        with mock.patch.object(m, "BUILDINGS", [b(0), b(1), b(2)]):
            self.assertEqual(self.run_with(Fast(rows)), 0)
        o = self.out()["buildings"]
        self.assertEqual((o["b0"]["kw"], o["b2"]["kw"], o["b2"]["future_rows_dropped"]), (9.0, None, 1))

    def test_dst_ambiguous_rows_are_unknown_not_stored(self):
        now = datetime(2026, 11, 1, 10, 30, tzinfo=timezone.utc)  # 02:30 PST
        rows = two_meter_rows(["2026-11-01 00:45:00", "2026-11-01 01:15:00", "2026-11-01 02:00:00"])
        with mock.patch.object(m, "now_utc", lambda: now):
            self.run_with(FakeSession(rows))
        ts = [e["ts"] for e in self.hist()["grimes"]]
        self.assertEqual(ts, ["2026-11-01 00:45:00", "2026-11-01 02:00:00"])

    def test_update_interval_reflects_observed_spacing(self):
        times = ["2026-10-14 02:00:00", "2026-10-14 02:15:00", "2026-10-14 02:30:00", "2026-10-14 02:45:00"]
        self.run_with(FakeSession(two_meter_rows(times)))
        out = json.loads((self.d / "campus_energy.json").read_text())
        self.assertEqual(out["update_interval_min"], 15)
        times = ["2026-10-14 02:00:00", "2026-10-14 02:30:00", "2026-10-14 03:00:00"]
        (self.d / "campus_energy_history.json").write_text("{}")
        self.run_with(FakeSession(two_meter_rows(times)))
        out = json.loads((self.d / "campus_energy.json").read_text())
        self.assertEqual(out["update_interval_min"], 30)

    def test_live_reading_is_latest_complete_row(self):
        times = ["2026-10-14 02:00:00", "2026-10-14 02:15:00"]
        self.run_with(FakeSession(two_meter_rows(times)))
        out = json.loads((self.d / "campus_energy.json").read_text())
        b = out["buildings"]["grimes"]
        self.assertEqual((b["kw"], b["timestamp"], b["status"]), (15.0, "2026-10-14 02:15:00", "online"))


class AnomalyTests(unittest.TestCase):
    """The old check compared a reading with the last two hours, itself included."""

    def days(self, kw_at, dates=("2026-12-07", "2026-12-08", "2026-12-09")):
        out = []
        for d in dates:
            for q in range(96):
                dt = datetime.strptime(d, "%Y-%m-%d").replace(hour=q // 4, minute=q % 4 * 15)
                out.append((dt, dt.strftime(FMT), kw_at(dt.hour + dt.minute / 60)))
        return out

    @staticmethod
    def ramp(h):
        return 40.0 if h < 6 else 160.0 if h >= 7 else 40.0 + 120 * (h - 6)

    def test_a_morning_start_like_every_other_morning_is_no_anomaly(self):
        self.assertIsNone(m.detect_anomaly(self.days(self.ramp), 130.0, "2026-12-10 06:45:00"))

    def test_the_same_load_at_three_in_the_morning_is(self):
        a = m.detect_anomaly(self.days(self.ramp), 130.0, "2026-12-10 03:00:00")
        self.assertEqual((a["type"], a["avg"], a["ratio"]), ("high", 40.0, 3.25))
        self.assertEqual(m.detect_anomaly(self.days(self.ramp), 12.0, "2026-12-10 12:00:00")["type"], "low")

    def test_no_verdict_without_two_like_days_or_on_a_holiday(self):
        self.assertIsNone(m.detect_anomaly(self.days(self.ramp, ("2026-12-09",)), 900.0, "2026-12-10 03:00:00"))
        self.assertIsNone(m.detect_anomaly(self.days(self.ramp), 900.0, "2026-12-12 03:00:00"))        # Saturday, weekdays only
        self.assertIsNone(m.detect_anomaly(self.days(self.ramp), 900.0, "2026-12-25 03:00:00"))        # year-end closure


class PacificDayFileTests(CampusBase):
    """data/history/<Pacific date>.json keeps every observation past the 24 h history."""

    def day(self, date):
        return json.loads((self.d / "history" / f"{date}.json").read_text())

    def test_rows_are_filed_by_pacific_wall_date_not_utc_run_date(self):
        # 22:00 PDT on Oct 13 is already Oct 14 in UTC; it belongs to the Oct 13 file.
        (self.d / "campus_energy_history.json").write_text(json.dumps(
            {"grimes": [{"kw": 12.0, "ts": "2026-10-13 22:00:00", "t": "05:00"}]}))
        self.run_with(FakeSession(two_meter_rows(["2026-10-14 03:00:00"])))
        self.assertEqual(self.day("2026-10-13")["buildings"]["grimes"], [["2026-10-13 22:00:00", 12.0]])
        self.assertEqual(self.day("2026-10-14")["buildings"]["grimes"], [["2026-10-14 03:00:00", 15.0]])
        self.assertEqual(self.day("2026-10-14")["timezone"], "America/Los_Angeles")
        index = json.loads((self.d / "history" / "index.json").read_text())
        self.assertEqual(index["dates"], ["2026-10-13", "2026-10-14"])
        self.assertEqual(index["timezone"], "America/Los_Angeles")

    def test_rows_older_than_24h_history_are_kept_and_reruns_do_not_duplicate(self):
        (self.d / "history").mkdir()
        (self.d / "history" / "2026-10-10.json").write_text(json.dumps(
            {"date": "2026-10-10", "timezone": "America/Los_Angeles",
             "buildings": {"grimes": [["2026-10-10 12:00:00", 9.0]]}}))
        times = ["2026-10-14 02:45:00", "2026-10-14 03:00:00"]
        self.run_with(FakeSession(two_meter_rows(times)))
        self.run_with(FakeSession(two_meter_rows(times)))
        self.assertEqual(self.day("2026-10-10")["buildings"]["grimes"], [["2026-10-10 12:00:00", 9.0]])
        self.assertEqual([r[0] for r in self.day("2026-10-14")["buildings"]["grimes"]], times)
        index = json.loads((self.d / "history" / "index.json").read_text())
        self.assertEqual(index["dates"], ["2026-10-10", "2026-10-14"])

    def test_stale_rows_of_removed_buildings_are_not_filed(self):
        # A building dropped from BUILDINGS keeps old rows in the history file; they must
        # not create old date files that would misstate where retained history starts.
        (self.d / "campus_energy_history.json").write_text(json.dumps(
            {"stanley": [{"kw": 5.0, "ts": "2026-07-05 14:45:00", "t": "x"}]}))
        self.run_with(FakeSession(two_meter_rows(["2026-10-14 03:00:00"])))
        index = json.loads((self.d / "history" / "index.json").read_text())
        self.assertEqual(index["dates"], ["2026-10-14"])
        self.assertNotIn("stanley", self.day("2026-10-14")["buildings"])

    def test_ambiguous_fall_back_hour_is_not_filed(self):
        now = datetime(2026, 11, 1, 10, 30, tzinfo=timezone.utc)  # 02:30 PST
        rows = two_meter_rows(["2026-11-01 00:45:00", "2026-11-01 01:15:00", "2026-11-01 02:00:00"])
        with mock.patch.object(m, "now_utc", lambda: now):
            self.run_with(FakeSession(rows))
        self.assertEqual([r[0] for r in self.day("2026-11-01")["buildings"]["grimes"]],
                         ["2026-11-01 00:45:00", "2026-11-01 02:00:00"])


class OutageTests(CampusBase):
    def seed(self):
        for name in ("campus_energy.json",):
            (self.d / name).write_text('{"sentinel": 1}')
        (self.d / "daily").mkdir()
        (self.d / "daily" / "2026-10-14.json").write_text('{"sentinel": 2}')

    def assert_untouched(self):
        self.assertEqual((self.d / "campus_energy.json").read_text(), '{"sentinel": 1}')
        self.assertEqual((self.d / "daily" / "2026-10-14.json").read_text(), '{"sentinel": 2}')
        self.assertFalse((self.d / "campus_energy_history.json").exists())
        self.assertFalse((self.d / "history").exists())

    def test_login_503_aborts_without_writing(self):
        self.seed()
        s = FakeSession({}, login=Resp(503, "Service Unavailable"))
        with mock.patch("requests.Session", return_value=s):
            rc = m.run()
        self.assertNotEqual(rc, 0)
        self.assert_untouched()

    def test_maintenance_page_aborts(self):
        self.seed()
        s = FakeSession({}, login=Resp(200, "<html><h1>Site is down for scheduled maintenance</h1></html>"))
        with mock.patch("requests.Session", return_value=s):
            self.assertNotEqual(m.run(), 0)
        self.assert_untouched()

    def test_login_timeout_aborts(self):
        import requests
        self.seed()
        s = FakeSession({})
        s.get = mock.Mock(side_effect=requests.Timeout("slow"))
        with mock.patch("requests.Session", return_value=s):
            self.assertNotEqual(m.run(), 0)
        self.assert_untouched()

    def test_401_still_rejected(self):
        self.seed()
        s = FakeSession({}, login=Resp(401, ""))
        with mock.patch("requests.Session", return_value=s):
            self.assertNotEqual(m.run(), 0)
        self.assert_untouched()

    def test_zero_online_after_fetch_aborts_without_writing(self):
        self.seed()
        rc = self.run_with(FakeSession({}))      # every meter 404 / no rows
        self.assertNotEqual(rc, 0)
        self.assert_untouched()

    def test_all_meters_5xx_aborts(self):
        self.seed()
        s = FakeSession({})
        s.get = mock.Mock(side_effect=lambda url, params=None, timeout=None:
                          Resp(200, "<html>ok</html>") if params is None else Resp(502, "bad gateway"))
        self.assertNotEqual(self.run_with(s), 0)
        self.assert_untouched()

    def test_requests_have_timeout(self):
        s = FakeSession(two_meter_rows(["2026-10-14 03:00:00"]))
        self.run_with(s)
        self.assertTrue(all(c[2] for c in s.calls))


if __name__ == "__main__":
    unittest.main()
