"""
BMO Campus-Wide Energy Fetcher v2
===================================
- One logger (MAC) and a list of meters per building; data/meter_registry.json says which of them exist
- Stores complete sums only: a slot where an expected meter is missing is published as partial, never as
  the building's demand, and stays out of campus totals
- Catches up to 7 days after an outage, in requests of at most 24 h
- Refuses or converts an export whose clock is wrong (BMO answered in UTC on 2026-11-04 to 11-08)
- Flags a reading far from the same clock time on earlier days
- CO2 + cost estimation, prediction (weighted rolling average)

Output: data/campus_energy.json + data/campus_energy_history.json (24 h)
        + data/history/<Pacific date>.json (every complete slot, by Pacific date; partial sums under "partial")
"""

import os, csv, io, json, re, sys, statistics, requests
from datetime import datetime, timedelta, timezone
from pathlib import Path
from zoneinfo import ZoneInfo

sys.path.insert(0, str(Path(__file__).resolve().parent / "scripts"))
import energy_rules as rules  # noqa: E402  (shared with the baseline, repair and health scripts)

try:
    from dotenv import load_dotenv
    load_dotenv()
except ImportError:
    pass

BMO_BASE = "https://www.buildingmanageronline.com"
BMO_USER = os.environ.get("BMO_USERNAME", "")
BMO_PASS = os.environ.get("BMO_PASSWORD", "")
TIMEZONE = "US/Pacific"
CO2_PER_KWH = 0.21
COST_PER_KWH = 0.15

# MACs audited 2026-10-23 against BMO "AcquiSuite Inventory": each entry must be the
# logger BMO lists under that building's name (prefer the "... New (as of ...)" logger
# when an old one stopped uploading). Grimes is listed in BMO as "Bechtel Center".
# Meter IDs for cory/davis/stanley/tan/birge/anthony come from the 2026-10-24
# discover_channels.py report (meters exposing a kW column, device 250 excluded);
# other re-mapped loggers still use the 3/76/77 template. Tolman (demolished, logger silent since 2018) and the
# Cory legacy logger (silent since 2012) were dropped.
BUILDINGS = [
    {"id":"grimes","name":"Grimes Engineering Center","mac":"001EC6000C5A","db":"dbU216ucberkelF682","meters":["3","76","77"]},
    {"id":"cory","name":"Cory Hall","mac":"001EC6001885","db":"dbU216ucberkelF682","meters":["29","58","63"]},
    {"id":"soda","name":"Soda Hall","mac":"001EC600187F","db":"dbU216ucberkelF682","meters":["3","76","77"]},
    {"id":"davis","name":"Davis Hall","mac":"001EC6000CD2","db":"dbU216ucberkelF682","meters":["1","2"]},
    {"id":"etch","name":"Etcheverry Hall","mac":"001EC600077A","db":"dbU216ucberkelF682","meters":["3","76","77"]},
    {"id":"hmm","name":"Hearst Memorial Mining","mac":"001EC6000450","db":"dbU216ucberkelF682","meters":["3","76","77"]},
    {"id":"hesse","name":"Hesse & O'Brien Hall","mac":"001EC6001CE7","db":"dbU216ucberkelF682","meters":["3","76","77"]},
    {"id":"sutardja","name":"Sutardja Dai Hall","mac":"001EC6001B32","db":"dbU216ucberkelF682","meters":["76","29","30","97"]},
    {"id":"mclaughlin","name":"McLaughlin Hall","mac":"001EC6001C79","db":"dbU216ucberkelF682","meters":["3","76","77"]},
    {"id":"stanley","name":"Stanley Hall","mac":"001EC600009A","db":"dbU216ucberkelF682","meters":["48","63","76"]},
    {"id":"tan","name":"Tan Hall","mac":"001EC6001473","db":"dbU216ucberkelF682","meters":["29","30"]},
    {"id":"latimer","name":"Latimer & Pimentel Hall","mac":"0050C230ECE6","db":"dbU216ucberkelF682","meters":["3","76","77"]},
    {"id":"birge","name":"Birge Hall","mac":"001EC6000777","db":"dbU216ucberkelF682","meters":["29","30","76"]},
    {"id":"hilde","name":"Hildebrand Hall","mac":"001EC600077D","db":"dbU216ucberkelF682","meters":["3","76","77"]},
    {"id":"lksc","name":"Li Ka Shing","mac":"001EC6000C83","db":"dbU216ucberkelF682","meters":["3","76","77"]},
    {"id":"koshland","name":"Koshland Hall","mac":"001EC6002AFC","db":"dbU216ucberkelF682","meters":["1","2","3","91","92","93","94"]},
    {"id":"wheeler","name":"Wheeler Hall","mac":"001EC6000C8C","db":"dbU216ucberkelF682","meters":["3","76","77"]},
    {"id":"dwinelle","name":"Dwinelle Hall","mac":"001EC600045C","db":"dbU216ucberkelF682","meters":["1","2","3","76","77","53","59"]},
    {"id":"barrows","name":"Barrows Hall","mac":"001EC600063F","db":"dbU216ucberkelF682","meters":["3","76","77"]},
    {"id":"moses","name":"Moses Hall","mac":"001EC6001BC1","db":"dbU216ucberkelF682","meters":["3","76","77"]},
    {"id":"stephens","name":"Stephens Hall","mac":"001EC6000CB6","db":"dbU216ucberkelF682","meters":["3","76","77"]},
    {"id":"wurster","name":"Wurster Hall","mac":"001EC6000B5F","db":"dbU216ucberkelF682","meters":["3","76","77"]},
    {"id":"giannini","name":"Giannini Hall","mac":"001EC6000CCA","db":"dbU216ucberkelF682","meters":["3","76","77"]},
    {"id":"morgan","name":"Morgan Hall","mac":"001EC6000C90","db":"dbU216ucberkelF682","meters":["3","76","77"]},
    {"id":"boalt","name":"Law Building (Boalt & Simon)","mac":"001EC6002AA3","db":"dbU216ucberkelF682","meters":["76","77"]},
    {"id":"mlk","name":"ML King, Eshleman & 2401 Bancroft","mac":"001EC600222C","db":"dbU216ucberkelF682","meters":["1"]},
    {"id":"rsf","name":"Rec Sports Facility","mac":"001EC6000CA0","db":"dbU216ucberkelF682","meters":["3","76","77"]},
    {"id":"chavez","name":"Chavez Center","mac":"001EC6000BB9","db":"dbU216ucberkelF682","meters":["3","76","77"]},
    {"id":"anthony","name":"Anthony Hall","mac":"001EC6001BBF","db":"dbU216ucberkelF682","meters":["1","30"]},
    {"id":"sproul","name":"Sproul Hall","mac":"001EC6000CAE","db":"dbU216ucberkelF682","meters":["3","76","77"]},
    {"id":"doe","name":"Doe Library","mac":"001EC6000C54","db":"dbU216ucberkelF682","meters":["3","76","77"]},
    {"id":"moffitt","name":"Moffitt Library","mac":"001EC6001C7B","db":"dbU216ucberkelF682","meters":["3","76","77"]},
    {"id":"uhall","name":"University Hall","mac":"001EC6002D3C","db":"dbU216ucberkelF682","meters":["76"]},
    {"id":"northgate","name":"North Gate Hall","mac":"001EC6070132","db":"dbU216ucberkelF682","meters":["3","76","77"]},
    {"id":"donner","name":"Donner Laboratory","mac":"001EC6000C24","db":"dbU216ucberkelF682","meters":["3","76","77"]},
    {"id":"bww","name":"Berkeley Way West","mac":"001EC600282B","db":"dbU216ucberkelF682","meters":["3","76","77"]},
    {"id":"mulford","name":"Mulford Hall","mac":"001EC6000CB2","db":"dbU216ucberkelF682","meters":["3","76","77"]},
]

KW_COLUMNS = [
    "kW total (kW)", "Active Power Total (kW)", "kW total", "kW",
    "kW del-rec (kW)", "Power Total (kW)", "kW del (kW)",
    "Watts Total (kW)", "Watts, Total (kW)", "kW Total (kW)",
]

OUTPUT_DIR = Path("./data")
OUTPUT_FILE = OUTPUT_DIR / "campus_energy.json"
HISTORY_FILE = OUTPUT_DIR / "campus_energy_history.json"

# History is time-windowed (not count-capped): GitHub's cron actually fires every
# few hours, so a fixed row count says nothing about elapsed time.
HISTORY_HOURS = 24         # rows kept, by BMO timestamp
FIRST_RUN_WINDOW_H = 2     # request window when a building has no stored rows
MAX_WINDOW_H = 7 * 24      # how far back a gap is filled after an outage
REQUEST_H = 24             # longest range asked for in one request
RECENT = timedelta(minutes=45)      # a meter this far behind the newest one is not reporting (LIVE limit)
FLAT_ZERO = timedelta(hours=6)      # an unbroken 0 kW this long is a suspect meter, not an empty building
REFERENCE_DAYS = 14        # stored days searched for the same clock time (anomaly check)

PT = ZoneInfo("America/Los_Angeles")
TS_FMT = "%Y-%m-%d %H:%M:%S"
TS_COL = "time (US/Pacific)"


class BMOOutage(Exception):
    """BMO unreachable / maintenance / 5xx: callers must NOT overwrite published data."""


_MAINTENANCE = re.compile(
    r"(under|scheduled|down for|offline for)\s+(scheduled\s+)?maintenance|"
    r"temporarily unavailable|service unavailable", re.I)


def now_utc():
    return datetime.now(timezone.utc)


def pacific_now():
    """Naive America/Los_Angeles wall time (BMO exports are naive Pacific)."""
    return now_utc().astimezone(PT).replace(tzinfo=None)


parse_pt = rules.parse_pt
is_ambiguous_pt = rules.is_ambiguous_pt


def bmo_param_time(dt):
    return dt.strftime("%Y-%m-%d+%H:%M:%S")


def create_session():
    s = requests.Session()
    s.auth = (BMO_USER, BMO_PASS)
    s.headers["User-Agent"] = "Mozilla/5.0 (Campus Energy v2)"
    try:
        r = s.get(f"{BMO_BASE}/members/", timeout=30)
    except requests.RequestException as e:
        raise BMOOutage("BMO unreachable: %s" % e)
    if r.status_code == 401:
        raise Exception("BMO login failed")
    if not 200 <= r.status_code < 300:
        raise BMOOutage("BMO login page HTTP %s" % r.status_code)
    if _MAINTENANCE.search(r.text[:5000]):
        raise BMOOutage("BMO maintenance page")
    return s


def _kw_from_row(row):
    for col in KW_COLUMNS:
        val = row.get(col)
        if val is not None:
            try:
                kw = float(val)
                if 0 <= kw < 50000:
                    return round(kw, 1)
            except (ValueError, TypeError):
                pass
    for col_name, val in row.items():
        if col_name and "kW" in col_name and "kWh" not in col_name:
            try:
                kw = float(val)
                if 0 <= kw < 50000:
                    return round(kw, 1)
            except (ValueError, TypeError):
                pass
    return None


def request_kw_rows(session, mac, db, meter_id, start, end):
    """One export request -> [(dt, ts, kw)] ascending, or None when the request failed.

    An empty list means BMO answered and has no rows. Rows with an unparsable or DST-ambiguous
    timestamp are unknown and dropped."""
    url = f"{BMO_BASE}/members/mbdev_export.php/{mac}_{meter_id}.csv"
    params = {
        "DB": db, "AS": mac, "MB": meter_id, "DOWNLOAD": "YES",
        "DATE_RANGE_STARTTIME": bmo_param_time(start),
        "DATE_RANGE_ENDTIME": bmo_param_time(end),
        "DELIMITER": "TAB", "COLNAMES": "ON", "EXPORTTIMEZONE": TIMEZONE,
    }
    try:
        r = session.get(url, params=params, timeout=20)
        if r.status_code != 200 or "<html" in r.text[:200].lower():
            return None
        out = []
        for row in csv.DictReader(io.StringIO(r.text), delimiter="\t"):
            ts = row.get(TS_COL) or ""
            dt = parse_pt(ts)
            if dt is None or is_ambiguous_pt(dt):
                continue
            kw = _kw_from_row(row)
            if kw is not None:
                out.append((dt, ts.strip(), kw))
        return sorted(out, key=lambda x: x[0])
    except (requests.RequestException, csv.Error):
        return None


def fetch_kw_rows(session, mac, db, meter_id, start, end):
    """[(ts, kw)] in [start, end]; [] for "no data" and for a failed request, never zero."""
    return [(ts, kw) for _, ts, kw in request_kw_rows(session, mac, db, meter_id, start, end) or []]


def fetch_building_rows(session, b, expected, start, now_pt):
    """-> ({meter: [(dt, ts, kw)]}, gap_from).

    The newest REQUEST_H come first. Older ranges are asked for only when every expected meter
    is answering again, so a retired meter does not cost a week of requests on every run. If an
    older request fails, gap_from is its start: slots from there on must not be stored yet,
    because the next run continues from the last stored slot and would never see the gap."""
    newest_from = max(start, now_pt - timedelta(hours=REQUEST_H))
    got = {m: request_kw_rows(session, b["mac"], b["db"], m, newest_from, now_pt) for m in b["meters"]}
    rows = {m: list(r or []) for m, r in got.items()}
    if start >= newest_from:
        return rows, None
    if not all(rows.get(m) for m in expected):
        return rows, newest_from
    a = start
    while a < newest_from:
        z = min(a + timedelta(hours=REQUEST_H), newest_from)
        for m in expected:
            older = request_kw_rows(session, b["mac"], b["db"], m, a, z)
            if older is None:
                return rows, a
            rows[m] += older
        a = z
    return rows, None


def fetch_latest_kw(session, mac, db, meter_id):
    """Latest single reading of one meter -> (kw, ts); kept for ad-hoc callers/tests."""
    now = pacific_now()
    rows = fetch_kw_rows(session, mac, db, meter_id, now - timedelta(hours=FIRST_RUN_WINDOW_H), now)
    return (rows[-1][1], rows[-1][0]) if rows else (None, None)


def slot_sums(per_meter, expected):
    """{meter: [(dt, ts, kw)]} -> [(slot, ts, kw_sum, meters)] ascending, one per 15-minute slot.

    Per meter the row nearest the quarter-hour mark counts; only meters with a row in the slot
    are summed, and `meters` says which. A sum is the building's demand only when `meters`
    equals the expected set -- the caller decides, nothing is mixed across slots."""
    slots = {}
    for m, rows in per_meter.items():
        if m not in expected:
            continue
        for dt, ts, kw in rows:
            slot = rules.slot_of(dt)
            old = slots.setdefault(slot, {}).get(m)
            if old is None or abs(dt - slot) < abs(old[0] - slot):
                slots[slot][m] = (dt, ts, kw)
    return [(slot, max(got.values())[1], round(sum(v[2] for v in got.values()), 1), [m for m in expected if m in got])
            for slot, got in sorted(slots.items())]


def latest_sum(sums):
    """The slot to publish: most meters reporting among the last 45 minutes of data, then newest."""
    if not sums:
        return None
    newest = sums[-1][0]
    return max((s for s in sums if newest - s[0] <= RECENT), key=lambda s: (len(s[3]), s[0]))


def flat_zero(sums, prev_entry, now_pt):
    """{"type", "since"} when the reading has been exactly 0 kW for FLAT_ZERO or longer, plus the start of
    the zero run (carried in the output, because a run only sees a few hours) -> (suspect, zero_since)."""
    if not sums or sums[-1][2] != 0:
        return None, None
    since = sums[-1][1]
    for _, ts, kw, _ in reversed(sums):
        if kw != 0:
            break
        since = ts
    else:
        old = (prev_entry or {}).get("zero_since")
        if parse_pt(old) and parse_pt(old) < parse_pt(since):
            since = old
    if now_pt - parse_pt(since) >= FLAT_ZERO:
        return {"type": "flat_zero", "since": since}, since
    return None, since


def window_start(last_stored, now_pt):
    """Request start: the last stored row, at least 2 h back (late uploads), at most MAX_WINDOW_H."""
    recent = now_pt - timedelta(hours=FIRST_RUN_WINDOW_H)
    if last_stored is None:
        return recent
    return max(min(last_stored, recent), now_pt - timedelta(hours=MAX_WINDOW_H))


def merge_slots(existing, new_rows):
    """[(ts, kw)] + complete new [(ts, kw)] -> {ts: kw}. A new row replaces every stored row of its slot."""
    new = {rules.slot_of(parse_pt(ts)): (ts, kw) for ts, kw in new_rows}
    out = {ts: kw for ts, kw in existing if parse_pt(ts) and rules.slot_of(parse_pt(ts)) not in new}
    out.update(new.values())
    return out


def merge_history(existing, new_rows, now_pt, run_t):
    """One row per new slot, no future stamps, a HISTORY_HOURS window by BMO timestamp."""
    old = {e["ts"]: e for e in existing or [] if e.get("ts")}
    merged = merge_slots([(ts, e.get("kw")) for ts, e in old.items()], new_rows)
    cutoff, limit = now_pt - timedelta(hours=HISTORY_HOURS), now_pt + rules.FUTURE
    return [{"kw": merged[ts], "ts": ts, "t": (old.get(ts) or {}).get("t") or run_t}
            for ts in sorted(merged, key=parse_pt) if cutoff <= parse_pt(ts) <= limit]


def load_days(day_dir, now_pt, days=REFERENCE_DAYS):
    """The last stored day files -> ({bid: [[ts, kw]]}, index.json). Future stamps are ignored."""
    out, limit = {}, now_pt + rules.FUTURE
    for i in range(days, -1, -1):
        day = (now_pt - timedelta(days=i)).strftime("%Y-%m-%d")
        for bid, rows in (_read_json(Path(day_dir) / f"{day}.json").get("buildings") or {}).items():
            out.setdefault(bid, []).extend(r for r in rows if parse_pt(r[0]) and parse_pt(r[0]) <= limit)
    return out, _read_json(Path(day_dir) / "index.json")


def _read_json(path):
    try:
        d = json.loads(Path(path).read_text(encoding="utf-8"))
        return d if isinstance(d, dict) else {}
    except (OSError, ValueError):
        return {}


def write_json_atomic(path, obj, **dump_kw):
    """Write via a temp file + rename so an interrupted run never leaves truncated JSON.

    dump_kw overrides the compact default (e.g. indent=2) so a file keeps its existing layout."""
    path = Path(path)
    tmp = path.with_suffix(path.suffix + ".tmp")
    tmp.write_text(json.dumps(obj, **(dump_kw or {"separators": (",", ":")})))
    os.replace(tmp, path)


def save_pacific_days(history, new_rows, partial_rows, out_dir, now_str, now_pt):
    """Merge rows into data/history/<Pacific date>.json and refresh its index.

    The 24 h campus_energy_history.json stays small because the campus map loads it; these
    per-date files keep every slot for multi-day periods. Dates are BMO's naive Pacific wall
    dates (America/Los_Angeles), never UTC run dates.
      new_rows      complete sums of this run, any age inside the catch-up window: one row per slot,
                    replacing whatever the file holds for that slot
      history       the 24 h file: only fills slots the day file does not have
      partial_rows  {bid: [(ts, kw, "76+77")]}: sums that lack a meter, kept under "partial" until the
                    complete sum of that slot arrives; never under "buildings"
    Rows of buildings removed from BUILDINGS and future stamps are not filed."""
    active = {b["id"] for b in BUILDINGS}
    cutoff, limit = now_pt - timedelta(hours=HISTORY_HOURS), now_pt + rules.FUTURE
    by_date = {}

    def file_rows(kind, bid, rows):
        for r in rows:
            t = parse_pt(r[0])
            if bid in active and t and t <= limit and rules.is_kw(r[1]):
                by_date.setdefault(r[0][:10], {}).setdefault(bid, {}).setdefault(kind, []).append(tuple(r))

    for bid, rows in history.items():
        file_rows("fill", bid, [(e.get("ts"), e.get("kw")) for e in rows or []
                                if parse_pt(e.get("ts")) and parse_pt(e.get("ts")) >= cutoff])
    for bid, rows in new_rows.items():
        file_rows("new", bid, rows)
    for bid, rows in (partial_rows or {}).items():
        file_rows("partial", bid, rows)
    day_dir = out_dir / "history"
    day_dir.mkdir(parents=True, exist_ok=True)
    for date, buildings in by_date.items():
        path = day_dir / f"{date}.json"
        day = _read_json(path)
        stored, partial = day.get("buildings") or {}, day.get("partial") or {}
        for bid, kinds in buildings.items():
            have = [(r[0], r[1]) for r in stored.get(bid, [])
                    if isinstance(r, list) and len(r) == 2 and parse_pt(r[0]) and parse_pt(r[0]) <= limit]
            taken = {rules.slot_of(parse_pt(ts)) for ts, _ in have}
            fill = [r for r in kinds.get("fill", []) if rules.slot_of(parse_pt(r[0])) not in taken]
            merged = merge_slots(have + fill, kinds.get("new", []))
            if merged:
                stored[bid] = [[ts, merged[ts]] for ts in sorted(merged, key=parse_pt)]
            full = {rules.slot_of(parse_pt(ts)) for ts in merged}
            part = {rules.slot_of(parse_pt(r[0])): list(r) for r in partial.get(bid, []) + kinds.get("partial", [])}
            part = [part[s] for s in sorted(part) if s not in full]
            if part:
                partial[bid] = part
            else:
                partial.pop(bid, None)
        day.update({"date": date, "timezone": "America/Los_Angeles", "buildings": stored})
        day.pop("partial", None)
        if partial:
            day["partial"] = partial
        write_json_atomic(path, day)
    dates = sorted(p.stem for p in day_dir.glob("????-??-??.json"))
    index = _read_json(day_dir / "index.json")
    write_json_atomic(day_dir / "index.json",
                      {"dates": dates, "timezone": "America/Los_Angeles", "updated_utc": now_str,
                       # rows filed from this moment on are complete sums, one per slot
                       "complete_rows_from": index.get("complete_rows_from") or now_pt.strftime(TS_FMT)})


def observed_interval_min(history):
    """Median spacing of stored rows (gaps over 3 h ignored); None if undeterminable."""
    diffs = []
    for rows in history.values():
        ts = sorted(t for t in (parse_pt(e.get("ts")) for e in rows) if t)
        diffs += [(b - a).total_seconds() / 60 for a, b in zip(ts, ts[1:])
                  if 0 < (b - a).total_seconds() <= 3 * 3600]
    return round(statistics.median(diffs)) if diffs else None


# Soda logger 250 exposes two distinct electric demand channels alongside flow.
# Never add these to the legacy building aggregate: feeder boundaries unverified.
def fetch_soda_electric_channels(session, previous=()):
    b = next(b for b in BUILDINGS if b["id"] == "soda")
    url = f"{BMO_BASE}/members/mbdev_export.php/{b['mac']}_250.csv"
    columns = ["Electric Main#1 (#...213) Demand (kW)",
               "Electric Main#2 (#...378) Demand (kW)"]
    channels = [{"device_id": "250", "column": col, "unit": "kW",
                 "kw": None, "timestamp": None, "timezone": "America/Los_Angeles",
                 "source": url, "status": "unavailable"} for col in columns]
    for c in channels:
        old = next((v for v in previous if v.get("column") == c["column"]), {})
        c["last_observed_at"] = old.get("timestamp") if old.get("kw") is not None else old.get("last_observed_at")
    now = pacific_now()
    params = {"DB": b["db"], "AS": b["mac"], "MB": "250", "DOWNLOAD": "YES",
              "DATE_RANGE_STARTTIME": bmo_param_time(now-timedelta(hours=2)),
              "DATE_RANGE_ENDTIME": bmo_param_time(now),
              "DELIMITER": "TAB", "COLNAMES": "ON", "EXPORTTIMEZONE": TIMEZONE}
    try:
        r = session.get(url, params=params, timeout=20)
        if r.status_code != 200 or "<html" in r.text[:200].lower():
            return channels
        rows = list(csv.DictReader(io.StringIO(r.text), delimiter="\t"))
        if not rows:
            return channels
        row = rows[-1]
        for c in channels:
            c["timestamp"] = row.get("time (US/Pacific)") or None
            c["status"] = "column_missing" if c["column"] not in row else "invalid_or_missing"
            try:
                value = float(row.get(c["column"]))
                if 0 <= value < 50000:
                    c["kw"] = value
                    c["status"] = "observed"
                    c["last_observed_at"] = c["timestamp"]
            except (TypeError, ValueError):
                pass
    except requests.RequestException:
        pass
    return channels


# ── Flow channels (water / steam / condensate / irrigation) ───────────────
# Discovered by scripts/discover_channels.py → data/bmo_channels_report.json:
# 29 buildings expose non-electric channels, almost all on meter #250 (plus a
# few odd slots). Column names vary per site, so channels are classified by
# regex; only the Ave-Rate style columns are summed (Min/Max/Inst skipped).
import re as _re

FLOW_METERS = {
    "grimes": ["250"], "cory": ["250"], "soda": ["250"], "davis": ["250"],
    "etch": ["250"], "hmm": ["250"], "hesse": ["250"], "mclaughlin": ["250"],
    "latimer": ["250"], "birge": ["250"], "hilde": ["250"], "lksc": ["1"],
    "wheeler": ["250"], "dwinelle": ["250", "53"], "barrows": ["250"],
    "moses": ["250"], "stephens": ["250"], "wurster": ["250"],
    "giannini": ["250"], "morgan": ["250"], "rsf": ["250"],
    "chavez": ["250", "3"], "sproul": ["250"], "doe": ["250"],
    "moffitt": ["250"], "northgate": ["2"], "donner": ["250"],
    "bww": ["250"], "mulford": ["250"],
}

_FLOW_UNIT = _re.compile(r"\((cfm|gpm|lb/hr)\)", _re.I)


def _classify_flow_col(col):
    """column name -> (kind, unit) or None. Rate columns only."""
    c = col.lower()
    m = _FLOW_UNIT.search(c)
    if not m:
        return None
    if "min (" in c or "max (" in c or "instantaneous" in c:
        return None
    unit = m.group(1)
    if "irrig" in c:
        kind = "irrigation"
    elif "condensate" in c:
        kind = "condensate"
    elif "steam" in c:
        kind = "steam"
    elif "water" in c:
        kind = "water"
    else:
        return None
    return kind, unit


def _aggregate_flow_row(row):
    """last CSV row -> partial sums per kind, CFm converted to GPM."""
    by_kind = {}
    cols = {}
    for col in row.keys():
        k = _classify_flow_col(col)
        if k:
            cols.setdefault(k[0], []).append((col, k[1]))
    for kind, cands in cols.items():
        low = [(c, u, c.lower()) for c, u in cands]
        use = ([(c, u) for c, u, l in low if "ave" in l]
               or [(c, u) for c, u, l in low if "rate" in l]
               or cands)
        total = 0.0
        got = False
        for col, unit in use:
            try:
                v = float(row.get(col))
            except (TypeError, ValueError):
                continue
            if not (0 <= v < 1e6):
                continue
            total += v * 7.481 if unit == "cfm" else v
            got = True
        if got:
            by_kind[kind] = round(total, 2)
    return by_kind


def fetch_flow(session, mac, db, meter_ids):
    """-> {'water_gpm','steam_lb_hr','condensate_gpm','irrigation_gpm','ts'} (None-filled)."""
    out = {"water_gpm": None, "steam_lb_hr": None, "condensate_gpm": None,
           "irrigation_gpm": None, "ts": None}
    keymap = {"water": "water_gpm", "steam": "steam_lb_hr",
              "condensate": "condensate_gpm", "irrigation": "irrigation_gpm"}
    now = pacific_now()
    start = now - timedelta(hours=2)
    for mid in meter_ids:
        url = f"{BMO_BASE}/members/mbdev_export.php/{mac}_{mid}.csv"
        params = {
            "DB": db, "AS": mac, "MB": mid, "DOWNLOAD": "YES",
            "DATE_RANGE_STARTTIME": bmo_param_time(start),
            "DATE_RANGE_ENDTIME": bmo_param_time(now),
            "DELIMITER": "TAB", "COLNAMES": "ON", "EXPORTTIMEZONE": TIMEZONE,
        }
        try:
            r = session.get(url, params=params, timeout=20)
            if r.status_code != 200 or "<html" in r.text[:200].lower():
                continue
            rows = list(csv.DictReader(io.StringIO(r.text), delimiter="\t"))
            if not rows:
                continue
            last = rows[-1]
            out["ts"] = last.get("time (US/Pacific)", out["ts"])
            for kind, v in _aggregate_flow_row(last).items():
                key = keymap[kind]
                out[key] = round((out[key] or 0.0) + v, 2)
        except Exception:
            continue
    return out


def load_history():
    return _read_json(HISTORY_FILE)


def _day_type(dt):
    return "special" if rules.special_day(dt) else "weekend" if dt.weekday() >= 5 else "weekday"


def detect_anomaly(earlier, kw, ts):
    """Is this reading far from the same clock time on earlier days of the same type?

    `earlier` = [(slot, ts, kw)] valid stored slots. The reference is the median of the rows
    within 30 minutes of the reading's clock time on earlier dates (weekday / weekend); it needs
    two dates. Comparing with the last two hours instead (as before) flags every morning start-up
    and includes the reading in its own reference. Holidays and the year-end closure get no verdict."""
    now = parse_pt(ts)
    if kw is None or now is None or _day_type(now) == "special":
        return None
    minute = now.hour * 60 + now.minute
    near, days = [], set()
    for slot, _, v in earlier:
        if slot.date() >= now.date() or _day_type(slot) != _day_type(now):
            continue
        if abs(slot.hour * 60 + slot.minute - minute) <= 30:
            near.append(v)
            days.add(slot.date())
    if len(days) < 2:
        return None
    ref = statistics.median(near)
    kind = "high" if kw > ref * 1.5 and kw - ref >= 5 else "low" if ref > 10 and kw < ref * 0.3 else None
    if kind is None:
        return None
    return {"type": kind, "current": kw, "avg": round(ref, 1), "ratio": round(kw / ref, 2) if ref else None,
            "basis": "median of the same clock time on %d earlier %ss" % (len(days), _day_type(now))}


def predict_next(history, bid):
    pts = history.get(bid, [])
    recent = [p["kw"] for p in pts[-4:] if p.get("kw")]
    if len(recent) < 2:
        return None
    weights = list(range(1, len(recent) + 1))
    return round(sum(v * w for v, w in zip(recent, weights)) / sum(weights), 1)


def run():
    """Fetch, merge, publish. Returns a process exit code.

    Non-zero (nothing written) when BMO is down or no building answered: the
    previously published files then remain and pages show them as older
    readings instead of a fabricated all-zero campus.
    """
    now_str = now_utc().strftime(TS_FMT)
    run_t = now_utc().strftime("%H:%M")
    now_pt = pacific_now()
    print(f"BMO Campus Energy v2 — {now_str} UTC / {now_pt.strftime(TS_FMT)} Pacific")

    try:
        session = create_session()
    except BMOOutage as e:
        print(f"::error::BMO outage, keeping previous data: {e}")
        return 2
    except Exception as e:
        print(f"::error::BMO login failed: {e}")
        return 1
    print("  ✓ Logged in\n")

    history = load_history()
    prev_out = _read_json(OUTPUT_FILE)
    prev_b = prev_out.get("buildings") or {}
    registry = rules.load_registry()
    stored, index = load_days(OUTPUT_DIR / "history", now_pt)
    complete_from = parse_pt(index.get("complete_rows_from"))

    # 1. Read every building first: whether the export's clock is right only shows across all of them.
    fetched, expected = {}, {}
    for b in BUILDINGS:
        bid = b["id"]
        expected[bid] = rules.scope(registry, bid, b["mac"], b["meters"], [])["meters_expected"]
        stamps = [parse_pt(r[0]) for r in stored.get(bid, [])] + [parse_pt(e.get("ts")) for e in history.get(bid) or []]
        start = window_start(max((t for t in stamps if t and t <= now_pt + rules.FUTURE), default=None), now_pt)
        fetched[bid] = (start, *fetch_building_rows(session, b, expected[bid], start, now_pt))
    newest = sorted(max(r[-1][0] for r in rows.values() if r) for _, rows, _ in fetched.values() if any(rows.values()))
    if not newest:
        print("::error::0 buildings returned data (BMO outage?) — nothing written, previous files kept")
        return 3
    # one logger with a wrong clock is that building's problem; half of them or more is the export's
    offset = rules.export_clock_offset(newest[len(newest) // 2], now_pt)
    if offset is None:
        print("::error::export stamps lie in the future and are not UTC either — nothing written, previous files kept")
        return 4
    if offset:
        print(f"::warning::export answered in UTC, {offset} h ahead of Pacific — stamps converted")

    def fix(ts):
        return rules.utc_stamp_to_pt(ts) if offset and ts else ts

    results, new_rows, partial_rows = {}, {}, {}
    online = 0
    for b in BUILDINGS:
        bid, prev = b["id"], prev_b.get(b["id"]) or {}
        start, rows, gap_from = fetched[bid]
        per_meter, dropped = {}, 0
        for m, got in rows.items():
            got = [(parse_pt(fix(ts)), fix(ts), kw) for _, ts, kw in got] if offset else got
            per_meter[m] = [r for r in got if r[0] <= now_pt + rules.FUTURE and not is_ambiguous_pt(r[0])]
            dropped += len(got) - len(per_meter[m])
        # a slot whose mark lies before the window may lack its on-mark row
        sums = [s for s in slot_sums(per_meter, expected[bid]) if s[0] >= rules.slot_of(start)]
        complete = [s for s in sums if s[3] == expected[bid]]
        storable = [(ts, kw) for slot, ts, kw, _ in complete if gap_from is None or slot < rules.slot_of(gap_from)]
        last = latest_sum(sums)
        _, ts, kw, used = last or (None, None, None, [])
        partial = kw is not None and used != expected[bid]
        sc = rules.scope(registry, bid, b["mac"], b["meters"], used)
        suspect, zero_since = flat_zero(sums, prev, now_pt)
        in_total = kw is not None and sc["scope_complete"] and not suspect

        new_rows[bid] = storable
        partial_rows[bid] = [(t, v, "+".join(m)) for _, t, v, m in sums if m != expected[bid]]
        if kw is not None:
            online += 1
        if storable or bid in history:
            history[bid] = merge_history(history.get(bid), storable, now_pt, run_t)

        if partial:
            anomaly = prediction = None
        else:
            earlier, _ = rules.usable_rows(registry, bid, stored.get(bid), complete_from=complete_from)
            anomaly = detect_anomaly(earlier, kw, ts)
            prediction = predict_next(history, bid)
        whole = kw is not None and not partial
        results[bid] = {
            "name": b["name"].replace(" (Legacy)", ""),
            "kw": kw,
            "status": "offline" if kw is None else "suspect" if suspect else "online",
            "timestamp": ts,
            "mac": b["mac"],
            "meter": "+".join(used) if used else None,
            "meters_configured": b["meters"],
            "meters_last_complete": expected[bid] if whole else prev.get("meters_last_complete"),
            "partial": partial,
            "partial_runs": int(prev.get("partial_runs") or 0) + 1 if partial else 0,
            # which meters the kW stands for; only scope_complete readings enter the campus total
            **sc,
            "in_total": in_total,
            "suspect": suspect,
            "zero_since": zero_since,
            "future_rows_dropped": dropped,
            "predicted_kw": prediction,
            "anomaly": anomaly,
            "sparkline": [p["kw"] for p in history.get(bid, [])[-24:]],
            "est_daily_kwh": round(kw * 24) if whole else None,
            "est_daily_cost": round(kw * 24 * COST_PER_KWH, 2) if whole else None,
            "est_daily_co2_kg": round(kw * 24 * CO2_PER_KWH, 1) if whole else None,
        }

        if bid == "soda":
            channels = fetch_soda_electric_channels(session, (prev or {}).get("electricity_channels") or [])
            for c in channels:
                if c["kw"] is not None:
                    c["timestamp"] = c["last_observed_at"] = fix(c["timestamp"])
            results[bid]["electricity_channels"] = channels
            results[bid]["electricity_scope"] = "Separate demand channels; feeder overlap unverified; not summed"

        # flow channels (water/steam) where the logger exposes them
        if bid in FLOW_METERS:
            flow = fetch_flow(session, b["mac"], b["db"], FLOW_METERS[bid])
            flow["ts"] = fix(flow["ts"])
            results[bid]["flow"] = flow

        text = "no data" if kw is None else f"{kw} kW (m#{results[bid]['meter']})"
        notes = [n for n in ("partial, missing " + "+".join(sc["meters_missing"]) if partial else "",
                             "flat 0 kW since " + suspect["since"] if suspect else "",
                             "anomaly " + anomaly["type"] if anomaly else "") if n]
        print(f"  {'✅' if kw is not None else '·'} {b['name']:30s} {text}{'  ⚠️ ' + '; '.join(notes) if notes else ''}")

    if online == 0:                       # rows came back, but none usable
        print("::error::no usable reading from any building — nothing written, previous files kept")
        return 3

    counted = {bid: r["kw"] for bid, r in results.items() if r["in_total"]}
    left_out = {bid: r["kw"] for bid, r in results.items() if r["kw"] is not None and not r["in_total"]}
    total_kw = round(sum(counted.values()), 1)
    anomalies = {k: v["anomaly"] for k, v in results.items() if v.get("anomaly")}

    output = {
        "generated_at": now_str,
        # observed spacing of BMO rows (cron firing cadence is NOT the data cadence)
        "update_interval_min": observed_interval_min(history) or prev_out.get("update_interval_min"),
        "buildings_total": len(results),
        "buildings_online": online,
        "total_kw": total_kw,              # complete building readings only
        "total_kw_all_readings": round(total_kw + sum(left_out.values()), 1),
        "buildings_in_total": len(counted),
        "buildings_incomplete": sorted(left_out),
        "export_clock_offset_h": offset,
        "registry_version": registry.get("version"),
        "total_daily_kwh": round(total_kw * 24),
        "total_daily_cost": round(total_kw * 24 * COST_PER_KWH, 2),
        "total_daily_co2_kg": round(total_kw * 24 * CO2_PER_KWH, 1),
        "anomaly_count": len(anomalies),
        "anomalies": anomalies,
        "buildings": results,
    }

    OUTPUT_DIR.mkdir(parents=True, exist_ok=True)
    # Atomic writes: a cancelled run (the workflow cancels in-progress runs) must never commit truncated JSON.
    write_json_atomic(OUTPUT_FILE, output, indent=2)
    write_json_atomic(HISTORY_FILE, history, separators=(", ", ": "))
    save_pacific_days(history, new_rows, partial_rows, OUTPUT_DIR, now_str, now_pt)

    # ── Save daily snapshot (append to today's file) ──
    daily_dir = OUTPUT_DIR / "daily"
    daily_dir.mkdir(parents=True, exist_ok=True)
    today_str = now_utc().strftime("%Y-%m-%d")
    daily_file = daily_dir / f"{today_str}.json"
    try:
        with open(daily_file) as f:
            daily = json.load(f)
    except (FileNotFoundError, json.JSONDecodeError):
        daily = {"date": today_str, "readings": []}

    daily["readings"].append({
        "time": run_t,
        "total_kw": total_kw,
        "online": online,
        "buildings": counted,
        "incomplete": left_out,          # shown, not summed: a meter is missing or not the whole building
    })
    write_json_atomic(daily_file, daily, separators=(", ", ": "))

    # ── Update daily index ──
    daily_files = sorted(daily_dir.glob("*.json"))
    index = [f.stem for f in daily_files if f.stem != "index"]
    write_json_atomic(daily_dir / "index.json", {"days": index, "updated": now_str}, separators=(", ", ": "))

    print(f"\n  ✓ {online}/{len(results)} online | {total_kw} kW")
    print(f"  ✓ ~${output['total_daily_cost']}/day | ~{output['total_daily_co2_kg']} kg CO2/day")
    if anomalies:
        print(f"  ⚠️ Anomalies: {list(anomalies.keys())}")
    return 0


if __name__ == "__main__":
    sys.exit(run())
