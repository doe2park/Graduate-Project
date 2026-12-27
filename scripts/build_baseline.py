#!/usr/bin/env python3
"""
build_baseline.py -- hour-of-week median baselines + MAD z-score anomaly detection.

Per building:
  - baseline168: median kW for each (weekday, hour) slot, with sparse-slot
    fallbacks (weekday-class x hour -> hour -> overall median).
  - sigma: robust residual scale (1.4826 * MAD of kw - baseline).
  - validation: the same method fitted without the last 14 days and tested on
    them (out of sample). `ok` is the use gate; in-sample error proves nothing.
  - current z-score + anomaly flag (|z| > 3).
  - recent24: last 24 h of (kw, baseline, z) for frontend band charts.
  - events: recent episodes of |z| > 3 sustained >= MIN_EVENT_HOURS.

Hours are computed on EVERY run from all stored rows in data/history/<date>.json
(plus the rolling 24 h file): one row per 15-minute slot, at least MIN_SAMPLES of
the 4 slots, and only rows that belong to the building's current logger and meter
set (scripts/energy_rules.py, data/meter_registry.json). Up to cache v2 each run
overwrote an hour with the mean of the rows still inside the rolling 24 h window;
the last run to see an hour saw only its :45 row, so most "hourly means" were one
sample. v2 values from before the first stored day cannot be recomputed. They are
kept under `prehistory` in the cache, labelled, and used for nothing.

UC holidays and the year-end closure are left out of the baseline, the
validation, the events and the anomaly flag, and named in `special_days`.

Not in the baseline (listed in `excluded` with the reason): buildings whose meters
are known to be only part of the load, or without enough valid hours.

Timestamps: naive Pacific wall time throughout (occupancy patterns are local).

Usage:  python scripts/build_baseline.py [--rebuild]
          --rebuild  discard the cache; `prehistory` then comes from data/archive
Writes: data/energy_baseline.json (published, compact)
        data/energy_baseline_cache.json (hourly series; towt_baseline.py reads it)
"""
import json
import os
import sys
from collections import defaultdict
from datetime import datetime, timedelta, timezone
from zoneinfo import ZoneInfo

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import energy_rules as rules  # noqa: E402

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DATA = os.path.join(ROOT, 'data')
CACHE_PATH = os.path.join(DATA, 'energy_baseline_cache.json')
OUT_PATH = os.path.join(DATA, 'energy_baseline.json')

CACHE_VERSION = 3                          # 3: hours recomputed from the stored day files
# Hour-index origin (naive local). Legacy caches used 2026-01-01; a cache now
# records its own `epoch`, and a brand-new cache derives it from the data.
EPOCH = datetime(2026, 1, 1)
PT = ZoneInfo('America/Los_Angeles')
STALE_HOURS = 3                            # older current reading is shown, never flagged
RETAIN_DAYS = 150                          # cache horizon
Z_THRESH = 3.0
MIN_EVENT_HOURS = 2
EVENT_WINDOW_DAYS = 14
MIN_SLOT_N = 3                             # samples needed to trust a 168-slot
MIN_BUILDING_HOURS = 24                    # below this: no baseline published
MIN_SAMPLES = 3                            # of the 4 quarter-hour slots an hour needs
TEST_DAYS = 14                             # held out for the out-of-sample check
MIN_TRAIN_H, MIN_TEST_H = 336, 168         # 14 and 7 days of valid hours
MAX_CVRMSE, MAX_NMBE = 0.30, 0.10          # ASHRAE Guideline 14, hourly data


def pacific_now():
    return datetime.now(timezone.utc).astimezone(PT).replace(tzinfo=None)


is_ambiguous_pt = rules.is_ambiguous_pt


def hour_index(dt):
    return int((dt - EPOCH).total_seconds() // 3600)


def index_dt(idx):
    return EPOCH + timedelta(hours=idx)


def parse_ts(s):
    if not s:
        return None
    s = str(s).strip()
    for fmt in ('%Y-%m-%d %H:%M:%S', '%Y-%m-%dT%H:%M:%S', '%Y-%m-%d %H:%M'):
        try:
            return datetime.strptime(s[:19], fmt)
        except ValueError:
            continue
    return None


def median(xs):
    xs = sorted(xs)
    n = len(xs)
    if not n:
        return None
    m = n // 2
    return xs[m] if n % 2 else (xs[m - 1] + xs[m]) / 2.0


def load_json(path):
    try:
        with open(path) as f:
            return json.load(f)
    except Exception:
        return None


# ── series ingestion ────────────────────────────────────────────────────────

def point(ts, kw):
    """(naive PT datetime, kW) or None for unusable / DST-ambiguous samples."""
    dt = parse_ts(ts)
    if dt is None or is_ambiguous_pt(dt):
        return None
    if isinstance(kw, bool) or not isinstance(kw, (int, float)) or not kw > 0:
        return None
    return dt, float(kw)


def hourly_means(slots):
    """[(slot, ts, kw)], one per 15-minute slot -> {hour_index: mean kW}. Hours with fewer than
    MIN_SAMPLES slots are left out; so are hours at 0 kW throughout (a dead meter, not a load)."""
    acc = defaultdict(list)
    for slot, _, kw in slots:
        acc[hour_index(slot)].append(kw)
    return {i: round(sum(v) / len(v), 2) for i, v in acc.items() if len(v) >= MIN_SAMPLES and any(v)}


def parse_epoch(s):
    try:
        return datetime.strptime(str(s)[:10], '%Y-%m-%d')
    except ValueError:
        return None


def stored_rows():
    """-> ({(bid, repaired): [(ts, kw)]}, first stored date, complete_rows_from) from data/history and the 24 h file."""
    rows, folder = defaultdict(list), os.path.join(DATA, 'history')
    names = sorted(fn for fn in (os.listdir(folder) if os.path.isdir(folder) else []) if fn[:2] == '20' and fn.endswith('.json'))
    floor = (pacific_now() - timedelta(days=RETAIN_DAYS)).strftime('%Y-%m-%d')
    for fn in names:
        if fn[:10] < floor:
            continue
        day = load_json(os.path.join(folder, fn)) or {}
        for bid, got in (day.get('buildings') or {}).items():
            rows[bid, bool(day.get('repaired'))] += [(r[0], r[1]) for r in got]
    seen = {(bid, ts) for (bid, _), got in rows.items() for ts, _ in got}
    for bid, got in (load_json(os.path.join(DATA, 'campus_energy_history.json')) or {}).items():
        rows[bid, False] += [(e.get('ts'), e.get('kw')) for e in got or [] if (bid, e.get('ts')) not in seen]
    index = load_json(os.path.join(folder, 'index.json')) or {}
    return rows, names[0][:10] if names else None, rules.parse_pt(index.get('complete_rows_from'))


def archive_points():
    """Daily archive snapshots -> {bid: {hour_index: kw}}: one reading each, not an hourly mean."""
    out, arch = defaultdict(dict), os.path.join(DATA, 'archive')
    for fn in sorted(os.listdir(arch)) if os.path.isdir(arch) else []:
        if fn.startswith('buildings_') or not fn.endswith('.json'):
            continue
        for bid, b in ((load_json(os.path.join(arch, fn)) or {}).get('buildings') or {}).items():
            p = point(b.get('timestamp'), b.get('kw'))
            if p:
                out[bid][p[0]] = p[1]
    return out


def collect(rebuild=False, registry=None):
    """-> (series {bid: {hour_index: kw}}, prehistory (same shape, not used), current snapshot,
    exclusions {bid: reason}). Sets the global EPOCH."""
    global EPOCH
    registry = rules.load_registry() if registry is None else registry
    cache = load_json(CACHE_PATH)
    cache = cache if isinstance(cache, dict) else None
    cur = load_json(os.path.join(DATA, 'campus_energy.json')) or {}
    rows, first_day, complete_from = stored_rows()
    first_day = rules.parse_pt(first_day + ' 00:00:00') if first_day else None
    snaps = archive_points() if rebuild or cache is None or (cache.get('version') or 1) < 2 else {}

    if cache is not None:
        EPOCH = parse_epoch(cache.get('epoch')) or datetime(2026, 1, 1)   # v1 caches: 2026
    else:
        firsts = [dt for pts in snaps.values() for dt in pts] + [first_day] * bool(first_day)
        firsts += [t for got in rows.values() for t in (rules.parse_pt(ts) for ts, _ in got) if t]
        EPOCH = datetime((min(firsts) if firsts else pacific_now()).year, 1, 1)

    feed = cur.get('buildings') or {}
    out, reasons = {}, {}
    for bid, repaired in sorted(rows):
        if feed and bid not in feed:
            continue
        p = rules.current_period(registry, bid) or {}
        if p.get('whole_building') == 'no':
            reasons[bid] = 'part of the building only: ' + (p.get('scope_note') or 'see data/meter_registry.json')
            continue
        slots, _ = rules.usable_rows(registry, bid, rows[bid, repaired], repaired, complete_from)
        out.setdefault(bid, {}).update(hourly_means(slots))

    before = hour_index(first_day) if first_day else None
    floor = hour_index(pacific_now() - timedelta(days=RETAIN_DAYS))
    pre = {bid: {hour_index(dt): kw for dt, kw in pts.items()} for bid, pts in snaps.items()}
    if not snaps:
        for bid, ser in ((cache or {}).get('prehistory' if (cache or {}).get('version') == CACHE_VERSION else 'series') or {}).items():
            pre[bid] = {int(k): v for k, v in ser.items()}
    pre = {bid: {k: v for k, v in sorted(ser.items()) if k >= floor and (before is None or k < before)}
           for bid, ser in pre.items() if not feed or bid in feed}
    return out, {b: v for b, v in pre.items() if v}, cur, reasons


# ── baseline math ───────────────────────────────────────────────────────────

def build_baseline(series):
    """-> (baseline168, sigma, zfn) or (None, None, None) if too sparse."""
    series = {k: v for k, v in series.items() if not rules.special_day(index_dt(k))}
    if len(series) < MIN_BUILDING_HOURS:
        return None, None, None
    slots = [[] for _ in range(168)]
    by_class = {}                          # (is_weekend, hour) -> []
    by_hour = [[] for _ in range(24)]
    allv = []
    for idx, v in series.items():
        dt = index_dt(idx)
        dow, hr = dt.weekday(), dt.hour
        slots[dow * 24 + hr].append(v)
        by_class.setdefault((dow >= 5, hr), []).append(v)
        by_hour[hr].append(v)
        allv.append(v)
    overall = median(allv)
    baseline = []
    for s in range(168):
        dow, hr = divmod(s, 24)
        if len(slots[s]) >= MIN_SLOT_N:
            baseline.append(round(median(slots[s]), 1))
        elif len(by_class.get((dow >= 5, hr), [])) >= MIN_SLOT_N:
            baseline.append(round(median(by_class[(dow >= 5, hr)]), 1))
        elif len(by_hour[hr]) >= MIN_SLOT_N:
            baseline.append(round(median(by_hour[hr]), 1))
        else:
            baseline.append(round(overall, 1))
    resid = []
    for idx, v in series.items():
        dt = index_dt(idx)
        resid.append(v - baseline[dt.weekday() * 24 + dt.hour])
    mr = median(resid) or 0.0
    mad = median([abs(r - mr) for r in resid]) or 0.0
    sigma = max(1.4826 * mad, 1.5, 0.05 * (overall or 0))
    sigma = round(sigma, 2)

    def zfn(dt, kw):
        base = baseline[dt.weekday() * 24 + dt.hour]
        return base, round((kw - base) / sigma, 2)

    return baseline, sigma, zfn


def errors(actual, predicted):
    """(CV(RMSE), NMBE) as fractions of the mean measured value; NMBE > 0 = measured above predicted."""
    mean = sum(actual) / len(actual)
    res = [a - p for a, p in zip(actual, predicted)]
    return (sum(r * r for r in res) / len(res)) ** 0.5 / mean, sum(res) / (len(res) * mean)


def split_hours(series):
    """Time split of the ordinary days -> (train, test, first test date) or None: test = the last TEST_DAYS dates."""
    ordinary = {k: v for k, v in series.items() if not rules.special_day(index_dt(k))}
    dates = sorted({index_dt(k).date() for k in ordinary})
    if len(dates) <= TEST_DAYS:
        return None
    cut = dates[-TEST_DAYS]
    train = {k: v for k, v in ordinary.items() if index_dt(k).date() < cut}
    test = {k: v for k, v in ordinary.items() if index_dt(k).date() >= cut}
    if len(train) < MIN_TRAIN_H or len(test) < MIN_TEST_H:
        return None
    return train, test, cut


def validate(series):
    """Fit on the earlier days, test on the last TEST_DAYS ordinary days."""
    out = {'cvrmse_oos': None, 'nmbe_oos': None, 'n_train_h': None, 'n_test_h': None, 'test_from': None, 'ok': None}
    split = split_hours(series)
    if split:
        train, test, cut = split
        base = build_baseline(train)[0]
        keys = sorted(test)
        cv, nmbe = errors([test[k] for k in keys], [base[index_dt(k).weekday() * 24 + index_dt(k).hour] for k in keys])
        out.update(cvrmse_oos=round(cv, 3), nmbe_oos=round(nmbe, 4), n_train_h=len(train), n_test_h=len(test),
                   test_from=str(cut), ok=cv <= MAX_CVRMSE and abs(nmbe) <= MAX_NMBE)
    return out


def find_events(series, zfn):
    floor = hour_index(pacific_now() - timedelta(days=EVENT_WINDOW_DAYS))
    pts = sorted((k, v) for k, v in series.items() if k >= floor and not rules.special_day(index_dt(k)))
    events, run = [], []
    for idx, kw in pts:
        base, z = zfn(index_dt(idx), kw)
        if abs(z) > Z_THRESH:
            if run and idx - run[-1][0] > 1:   # gap breaks the episode
                if len(run) >= MIN_EVENT_HOURS:
                    events.append(run)
                run = []
            run.append((idx, kw, z))
        else:
            if len(run) >= MIN_EVENT_HOURS:
                events.append(run)
            run = []
    if len(run) >= MIN_EVENT_HOURS:
        events.append(run)
    out = []
    for ep in events[-8:]:
        zs = [p[2] for p in ep]
        peak = max(zs, key=abs)
        out.append({
            'start': index_dt(ep[0][0]).strftime('%Y-%m-%d %H:%M'),
            'end': index_dt(ep[-1][0]).strftime('%Y-%m-%d %H:%M'),
            'hours': len(ep),
            'peak_z': peak,
            'dir': 'high' if peak > 0 else 'low',
        })
    return out


def main(argv=None):
    argv = sys.argv[1:] if argv is None else argv
    all_series, prehistory, current_snap, excluded = collect('--rebuild' in argv)
    now = pacific_now()
    buildings_out = {}
    cache_out = {}

    for bid, series in sorted(all_series.items()):
        if series:
            cache_out[bid] = {str(k): v for k, v in sorted(series.items())}
        baseline, sigma, zfn = build_baseline(series)
        if baseline is None:
            excluded[bid] = 'fewer than %d valid hours (complete sums of the current meter set)' % MIN_BUILDING_HOURS
            continue

        cur_b = (current_snap.get('buildings') or {}).get(bid) or {}
        cur_kw = cur_b.get('kw')
        cur_ts = parse_ts(cur_b.get('timestamp'))
        current = {'kw': None, 'base': None, 'z': None, 'anomaly': False, 'ts': None, 'stale': False}
        comparable = not cur_b.get('partial') and not cur_b.get('suspect')   # a partial sum is not this load
        if (comparable and isinstance(cur_kw, (int, float)) and cur_kw > 0 and cur_ts
                and not is_ambiguous_pt(cur_ts)):
            base, z = zfn(cur_ts, cur_kw)
            stale = now - cur_ts > timedelta(hours=STALE_HOURS)
            current = {'kw': round(cur_kw, 1), 'base': base, 'z': z,
                       # an old reading (outage / slow cron) is displayed but never raised as an anomaly
                       # and neither is a holiday, for which the baseline has no pattern
                       'anomaly': (abs(z) > Z_THRESH) and not stale and not rules.special_day(cur_ts),
                       'ts': cur_ts.strftime('%Y-%m-%d %H:%M'), 'stale': stale,
                       'special_day': rules.special_day(cur_ts)}

        recent = []
        last_idx = max(series) if series else 0
        for idx, kw in sorted((k, v) for k, v in series.items() if k > last_idx - 24):
            dt = index_dt(idx)
            base, z = zfn(dt, kw)
            recent.append({'ts': dt.strftime('%Y-%m-%d %H:%M'),
                           'kw': kw, 'base': base, 'z': z})

        buildings_out[bid] = {
            'name': cur_b.get('name') or bid,
            'n_hours': sum(1 for k in series if not rules.special_day(index_dt(k))),
            'validation': validate(series),
            'sigma': sigma,
            'baseline168': baseline,
            'current': current,
            'recent24': recent,
            'events': find_events(series, zfn),
        }

    out = {
        '_schema': 'energy-baseline/1',
        '_doc': 'Hour-of-week median baseline + MAD z-scores, from hours with >= %d of 4 quarter-hour rows. '
                'baseline168 is indexed weekday*24+hour (Mon=0, Pacific). anomaly = |z| > %.1f, never on a special day. '
                'validation = fitted without the last %d ordinary days and tested on them; ok = CV(RMSE) <= %.0f %% and '
                '|NMBE| <= %.0f %%. Built by scripts/build_baseline.py.'
                % (MIN_SAMPLES, Z_THRESH, TEST_DAYS, MAX_CVRMSE * 100, MAX_NMBE * 100),
        'generated_at': now.strftime('%Y-%m-%d %H:%M:%S'),
        'z_threshold': Z_THRESH,
        'level_corrections': {},                  # kept for readers of schema 1; nothing is rescaled any more
        'special_days': {str(d): rules.special_day(d) for d in
                         (now.date() + timedelta(days=n) for n in range(-RETAIN_DAYS, 31)) if rules.special_day(d)},
        'excluded': {b: r for b, r in sorted(excluded.items())},
        'buildings': buildings_out,
    }
    with open(OUT_PATH, 'w') as f:
        json.dump(out, f, separators=(',', ':'))
    with open(CACHE_PATH, 'w') as f:
        json.dump({'_doc': 'hourly kW (naive PT, hours since `epoch`), recomputed from data/history on every run. '
                           '`prehistory`: hours before the first stored day, one reading or an unknown number of '
                           'readings each; kept for reference, not used',
                   'version': CACHE_VERSION, 'epoch': EPOCH.strftime('%Y-%m-%d'), 'min_samples': MIN_SAMPLES,
                   'series': cache_out, 'prehistory': {b: {str(k): v for k, v in ser.items()} for b, ser in prehistory.items()}},
                  f, separators=(',', ':'))

    anom = [b for b, v in buildings_out.items() if v['current']['anomaly']]
    print('baseline: %d buildings, %d anomalous now %s' %
          (len(buildings_out), len(anom), anom or ''))


if __name__ == '__main__':
    main()
