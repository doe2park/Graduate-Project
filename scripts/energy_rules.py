"""energy_rules.py -- shared rules for reading the stored BMO demand rows.

One place for: Pacific time parsing, the 15-minute slot rule, the meter registry
(data/meter_registry.json), excluded periods, the export clock and the campus calendar.
Used by both BMO collectors and by the energy scripts next to this file. No network, no numpy.

Slot rule (collapse_slots). BMO loggers log on the quarter hour, a few seconds late,
and add the odd extra row between two marks. Stored files also hold two rows a second
apart where one is the sum of only some meters. One 15-minute slot must count once:
  1. rows at most PAIR_S apart are one observation: keep the HIGHEST. A meter's kW is
     never negative, so a sum that lacks a meter is never above the complete sum.
  2. of the observations left in the slot keep the one nearest the quarter-hour mark;
     the others are extra logger rows, not a second interval.
The rule cannot tell a lone partial sum from a real drop; excluded_periods and
scripts/repair_history.py handle those where there is evidence.
"""
import json
from datetime import date, datetime, timedelta, timezone
from pathlib import Path
from zoneinfo import ZoneInfo

PT = ZoneInfo("America/Los_Angeles")
TS_FMT = "%Y-%m-%d %H:%M:%S"
SLOT = timedelta(minutes=15)
EARLY = timedelta(seconds=90)      # a row up to 90 s before the mark belongs to the coming slot
PAIR_S = 60
SPREAD_S = 120                     # a logger reads its meters within seconds; rows further apart are two readings
REGISTRY = Path(__file__).resolve().parents[1] / "data" / "meter_registry.json"


# ── time ────────────────────────────────────────────────────────────────────

def parse_pt(s):
    """'YYYY-MM-DD HH:MM:SS...' -> naive datetime, or None."""
    s = str(s).strip()[:19]
    if len(s) != 19 or s[10] != " ":
        return None
    try:
        return datetime.fromisoformat(s)          # 20x faster than strptime; a build parses ~10^6 stamps
    except ValueError:
        return None


def is_ambiguous_pt(naive):
    """True for the fall-back repeated hour or the spring-forward gap: no single instant."""
    return naive.replace(tzinfo=PT, fold=0).utcoffset() != naive.replace(tzinfo=PT, fold=1).utcoffset()


def slot_of(dt):
    t = dt + EARLY
    return t - timedelta(minutes=t.minute % 15, seconds=t.second, microseconds=t.microsecond)


def is_kw(v):
    return isinstance(v, (int, float)) and not isinstance(v, bool) and v == v and v >= 0


def collapse_slots(rows):
    """[(ts, kw)] -> ([(slot, ts, kw)] ascending, {"pairs", "extra"}): one row per 15-minute slot."""
    slots = {}
    for ts, kw in rows:
        dt = parse_pt(ts)
        if dt is None or not is_kw(kw) or is_ambiguous_pt(dt):
            continue
        slots.setdefault(slot_of(dt), []).append((dt, ts, kw))
    out, counts = [], {"pairs": 0, "extra": 0}
    for slot in sorted(slots):
        got, groups = sorted(slots[slot], key=lambda r: r[0]), []
        for r in got:
            if groups and (r[0] - groups[-1][-1][0]).total_seconds() <= PAIR_S:
                groups[-1].append(r)
                counts["pairs"] += 1
            else:
                groups.append([r])
        counts["extra"] += len(groups) - 1
        best = min(groups, key=lambda g: abs(g[0][0] - slot))
        _, ts, kw = max(best, key=lambda r: r[2])
        out.append((slot, ts, kw))
    return out, counts


def sum_slots(per_meter, expected):
    """{meter: [(dt, ts, kw)]} -> [(slot, ts, kw_sum, meters)] ascending, one per 15-minute slot.

    Only rows of one reading (within SPREAD_S) are added up: the reading with the most meters, then
    the one nearest the quarter-hour mark. `meters` says which are in the sum; it is the building's
    demand only when that equals `expected`, and that decision is the caller's."""
    slots = {}
    for m in expected:
        for dt, ts, kw in per_meter.get(m) or []:
            slots.setdefault(slot_of(dt), []).append((dt, ts, kw, m))
    out = []
    for slot in sorted(slots):
        readings = []
        for r in sorted(slots[slot]):
            if readings and (r[0] - readings[-1][0][0]).total_seconds() <= SPREAD_S:
                readings[-1].append(r)
            else:
                readings.append([r])
        best = max(readings, key=lambda g: (len({r[3] for r in g}), -abs((g[0][0] - slot).total_seconds())))
        got = {}
        for r in sorted(best, key=lambda r: abs(r[0] - slot)):
            got.setdefault(r[3], r)
        out.append((slot, max(r[0:2] for r in got.values())[1], round(sum(round(r[2], 1) for r in got.values()), 1),
                    [m for m in expected if m in got]))
    return out


# ── meter registry ──────────────────────────────────────────────────────────

def load_registry(path=None):
    try:
        reg = json.loads(Path(path or REGISTRY).read_text(encoding="utf-8"))
        return reg if isinstance(reg, dict) else {}
    except (OSError, ValueError):
        return {}


def current_period(registry, bid, mac=None):
    """The open registry period of a building, or None (also None when the logger differs)."""
    periods = ((registry.get("buildings") or {}).get(bid) or {}).get("periods") or []
    for p in reversed(periods):
        if p.get("valid_to") is None and (mac is None or p.get("mac") == mac):
            return p
    return None


def scope(registry, bid, mac, configured, reporting):
    """Which meters the published kW stands for.

    expected = configured meters that exist on the logger with a kW column (registry), so a
    template id the logger does not have never counts as missing. scope_complete needs every
    expected meter AND no evidence that those meters are only part of the building."""
    p = current_period(registry, bid, mac) or {}
    expected = [str(m) for m in (p.get("expected") or configured)]
    used = [str(m) for m in reporting]
    missing = [m for m in expected if m not in used]
    part = p.get("whole_building") == "no"
    return {
        "meters_expected": expected,
        "meters_reporting": used,
        "meters_missing": missing,
        "scope_complete": bool(used) and not missing and not part,
        "scope_note": p.get("scope_note") or None,
        "logger_valid_from": p.get("valid_from"),
    }


def excluded(registry, bid, dt, repaired=False, complete_from=None):
    """Reason text when a stored row must not be used as this building's demand, else None.

    An excluded period with no end runs until `complete_from`: the moment the collector began to
    store complete sums only (data/history/index.json `complete_rows_from`)."""
    p = current_period(registry, bid)
    start = parse_pt(p.get("valid_from")) if p else None
    if start and dt < start:
        return "before the current logger / meter set"
    if not repaired:
        for x in registry.get("excluded_periods") or []:
            if x.get("buildings") not in ("all", None) and bid not in x["buildings"]:
                continue
            a = parse_pt(x.get("from"))
            b = parse_pt(x.get("to")) if x.get("to") else (complete_from or datetime.max)
            if a and b and a <= dt <= b:
                return x.get("reason") or "excluded period"
    return None


def usable_rows(registry, bid, rows, repaired=False, complete_from=None):
    """Stored rows -> (one valid row per slot, {"pairs", "extra", "excluded"})."""
    keep, dropped = [], 0
    for r in rows or []:
        ts, kw = r[0], r[1]
        dt = parse_pt(ts)
        if dt is not None and excluded(registry, bid, dt, repaired, complete_from):
            dropped += 1
            continue
        keep.append((ts, kw))
    out, counts = collapse_slots(keep)
    counts["excluded"] = dropped
    return out, counts


# ── export clock ────────────────────────────────────────────────────────────

FUTURE = timedelta(minutes=5)


def export_clock_offset(newest, now_pt):
    """Hours by which an export's stamps run ahead of Pacific, from its newest row.

    0 = fine. BMO is asked for Pacific time, but from 2026-11-04 to 2026-11-08 it answered in
    UTC. Rows that end within 20 minutes of the UTC clock are proof of that and can be
    converted. Any other future stamp is unexplained: None, do not use the export."""
    if newest is None or newest <= now_pt + FUTURE:
        return 0
    offset = -now_pt.replace(tzinfo=PT).utcoffset()
    if abs(newest - (now_pt + offset)) <= timedelta(minutes=20):
        return round(offset.total_seconds() / 3600)
    return None


def utc_stamp_to_pt(ts):
    """'2026-11-04 15:15:00' read as UTC -> the Pacific wall stamp."""
    t = parse_pt(ts)
    return t.replace(tzinfo=timezone.utc).astimezone(PT).strftime(TS_FMT) if t else None


# ── campus calendar ─────────────────────────────────────────────────────────
# Rules: UC Berkeley People & Culture "Holidays and Holiday Policies for University Staff"
# (https://hr.berkeley.edu/node/4309): the named days, Saturday -> Friday, Sunday -> Monday.
# Year-end closure 2026/27 (https://hr.berkeley.edu/node/7627): Dec 24 - Jan 1, with Dec 28-30
# curtailment days. Other years use the same span as an assumption. Semester breaks are NOT
# modelled: they are ordinary working days for staff, with a different load.

def _nth(year, month, weekday, n):
    d = date(year, month, 1)
    d += timedelta(days=(weekday - d.weekday()) % 7)
    return d + timedelta(days=7 * (n - 1))


def _last(year, month, weekday):
    d = date(year + month // 12, month % 12 + 1, 1) - timedelta(days=1)
    return d - timedelta(days=(d.weekday() - weekday) % 7)


def _observed(d):
    return d - timedelta(days=1) if d.weekday() == 5 else d + timedelta(days=1) if d.weekday() == 6 else d


def holidays(year):
    thanksgiving = _nth(year, 11, 3, 4)
    return {
        _nth(year, 1, 0, 3): "Martin Luther King, Jr. Day",
        _nth(year, 2, 0, 3): "Presidents Day",
        _last(year, 3, 4): "Farmworkers Day",
        _last(year, 5, 0): "Memorial Day",
        _observed(date(year, 6, 19)): "Juneteenth",
        _observed(date(year, 7, 4)): "Independence Day",
        _nth(year, 9, 0, 1): "Labor Day",
        _observed(date(year, 11, 11)): "Veterans Day",
        thanksgiving: "Thanksgiving Day",
        thanksgiving + timedelta(days=1): "Day after Thanksgiving",
    }


def special_day(d):
    """Name of the UC holiday / year-end closure on this Pacific date, or None."""
    d = d.date() if isinstance(d, datetime) else d
    if (d.month, d.day) >= (12, 24) or (d.month, d.day) == (1, 1):
        return "Year-end closure"
    if _observed(date(d.year, 1, 1)) == d:
        return "New Year's Day (observed)"
    return holidays(d.year).get(d)
