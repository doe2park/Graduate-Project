#!/usr/bin/env python3
"""Fail visibly when the published energy feed is not what the pages take it for.

    python scripts/check_energy_health.py --data _data/data      (the data branch checkout)

Checks: collector and readings not stale; every expected meter reporting (data/meter_registry.json);
no flat line; the collector still reads the logger and meters the registry describes; export clock.
Exit 1 = at least one new problem. Problems listed in data/energy_known_issues.json are printed but
do not fail, until their review_by date; an entry whose problem is gone is reported for removal, unless it is
marked "intermittent".
Reads files only, writes nothing."""
import argparse
import json
import os
import sys
from datetime import datetime, timedelta, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path[:0] = [str(ROOT / "scripts"), str(ROOT)]
import energy_rules as rules  # noqa: E402

COLLECTOR_STALE = timedelta(hours=6)    # GitHub alone fires the 15-minute schedule every 4-5 h
READING_STALE = timedelta(hours=24)     # one building, while others go on
FLAT_ZERO = timedelta(hours=6)          # same as bmo_fetch_campus.FLAT_ZERO
# Longest run of one non-zero value in 2026-10-15 to 12-27: 5 h on a working meter; 13, 36 and 141 h on three that hung.
FLAT_LINE = timedelta(hours=12)
KNOWN = ROOT / "data" / "energy_known_issues.json"


def read(path):
    try:
        d = json.loads(Path(path).read_text(encoding="utf-8"))
        return d if isinstance(d, dict) else None
    except (OSError, ValueError):
        return None


def flat_since(points, last):
    """(start, value) of the unbroken run of equal values that ends the series, or None."""
    rows = sorted((t, p["kw"]) for p in points or [] if isinstance(p, dict) and rules.is_kw(p.get("kw"))
                  for t in [rules.parse_pt(p.get("ts"))] if t)
    if len(rows) < 4 or last is None or rows[-1][0] < last - timedelta(hours=1):
        return None
    start = rows[-1][0]
    for t, kw in reversed(rows):
        if kw != rows[-1][1]:
            break
        start = t
    return start, rows[-1][1]


def check(data, registry, config, now):
    """-> [(key, building or None, sentence)]. `now` is aware UTC; config = [(id, mac, meters)]."""
    out, now_pt = [], now.astimezone(rules.PT).replace(tzinfo=None)
    feeds = {}
    for name in ("campus_energy", "building_data"):
        feeds[name] = d = read(Path(data) / (name + ".json"))
        made = rules.parse_pt(d.get("generated_at")) if d else None       # naive UTC
        if made is None:
            out.append(("unreadable:" + name, None, name + ".json is missing, not JSON or has no generated_at"))
        elif now.replace(tzinfo=None) - made > COLLECTOR_STALE:
            out.append(("stale:" + name, None, "%s.json was last written %s UTC, %.0f h ago" % (
                name, made, (now.replace(tzinfo=None) - made).total_seconds() / 3600)))
    feed = feeds["campus_energy"] or {}
    rows = feed.get("buildings") or {}
    grimes = (feeds["building_data"] or {}).get("summary") or {}
    if grimes.get("scope_complete") is False:
        out.append(("lost_meter:grimes:detail", "grimes", "building_data.json lacks meter %s" % ", ".join(grimes.get("meters_missing") or ["?"])))
    if feed.get("export_clock_offset_h"):
        out.append(("clock", None, "BMO answers %s h ahead of Pacific; stamps are being converted" % feed["export_clock_offset_h"]))

    if not (registry.get("buildings") or {}):
        out.append(("unreadable:registry", None, "data/meter_registry.json is missing or empty"))
    for bid, mac, meters in config:
        p = rules.current_period(registry, bid)
        if p is None:
            out.append(("scope:" + bid, bid, "no current logger in the registry"))
        elif p.get("mac") != mac:
            out.append(("scope:" + bid, bid, "collector reads logger %s, registry describes %s" % (mac, p.get("mac"))))
        elif set(p.get("expected") or meters) - set(meters):
            out.append(("scope:" + bid, bid, "registry expects meter %s, which the collector does not ask for" %
                        ", ".join(sorted(set(p["expected"]) - set(meters)))))
    for bid in sorted(set(rows) - {c[0] for c in config}):
        out.append(("scope:" + bid, bid, "published, but not in the collector's list"))

    stamps = {b: rules.parse_pt(r.get("timestamp")) for b, r in rows.items() if rules.is_kw(r.get("kw"))}
    past = [t for t in stamps.values() if t and t <= now_pt + rules.FUTURE]
    newest = max(past, default=None)
    if rows and (newest is None or now_pt - newest > COLLECTOR_STALE):
        out.append(("stale:readings", None, "newest reading of any building: %s Pacific" % (newest or "none")))
    history = read(Path(data) / "campus_energy_history.json") or {}
    for bid, mac, meters in config if rows else []:
        r = rows.get(bid) or {}
        if not rules.is_kw(r.get("kw")):
            out.append(("silent:" + bid, bid, "no reading"))
            continue
        at = stamps[bid]
        if at is None or at > now_pt + rules.FUTURE:
            out.append(("clock:" + bid, bid, "reading time %s is unusable or in the future" % r.get("timestamp")))
        elif newest - at > READING_STALE:
            out.append(("silent:" + bid, bid, "last reading %s Pacific, others go on" % at))
        reporting = [m for m in str(r.get("meter") or "").split("+") if m]
        s = rules.scope(registry, bid, mac, meters, reporting)
        if s["meters_missing"] and r.get("partial_runs") != 1:      # missing in one run only: usually back in the next
            out.append(("lost_meter:%s:%s" % (bid, "+".join(s["meters_missing"])), bid,
                        "meter %s not reporting, only %s" % (", ".join(s["meters_missing"]), ", ".join(reporting) or "?")))
        extra = sorted(set(reporting) - set(s["meters_expected"]))
        if extra:
            out.append(("scope:" + bid, bid, "sum includes meter %s, which the registry does not expect" % ", ".join(extra)))
        if s["meters_missing"]:
            continue                    # what the rest of the meters read is not this building's load
        run = flat_since(history.get(bid), at)
        if run and at - run[0] >= (FLAT_ZERO if run[1] == 0 else FLAT_LINE):
            out.append(("flat:" + bid, bid, "exactly %s kW for at least %.0f h" % (run[1], (at - run[0]).total_seconds() / 3600)))
        elif r.get("suspect"):
            out.append(("flat:" + bid, bid, "0 kW since %s" % r["suspect"].get("since")))
    return out


def judge(problems, known, today):
    """-> (new, muted, notes): what fails, what is known, and entries that need care."""
    issues = {i.get("key"): i for i in (known or {}).get("issues") or []}
    new, muted, notes = [], [], []
    for key, _, text in problems:
        i = issues.get(key)
        if i is None:
            new.append("%s (%s)" % (text, key))
        elif str(i.get("review_by") or "") < today:
            new.append("%s (%s) — known since %s, review was due %s" % (text, key, i.get("since"), i.get("review_by")))
        else:
            muted.append("%s (%s) — %s" % (text, key, i.get("note")))
    seen = {p[0] for p in problems}
    for key, i in issues.items():
        if key not in seen and not i.get("intermittent"):
            notes.append("%s no longer occurs: remove it from data/energy_known_issues.json" % key)
    return new, muted, notes


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--data", default=str(ROOT / "data"), help="folder with campus_energy.json")
    ap.add_argument("--now", help="check as of this UTC time, YYYY-MM-DD HH:MM:SS (default: now)")
    a = ap.parse_args(argv)
    now = rules.parse_pt(a.now).replace(tzinfo=timezone.utc) if a.now else datetime.now(timezone.utc)
    import bmo_fetch_campus as collector
    config = [(b["id"], b["mac"], [str(m) for m in b["meters"]]) for b in collector.BUILDINGS]
    problems = check(a.data, rules.load_registry(), config, now)
    names = {b["id"]: b["name"] for b in collector.BUILDINGS}
    problems = [(k, b, "%s: %s" % (names.get(b, b), t) if b else t) for k, b, t in problems]
    new, muted, notes = judge(problems, read(KNOWN), now.strftime("%Y-%m-%d"))
    lines = ["::error title=Energy feed::" + t for t in new] + ["::warning title=Energy feed::" + t for t in notes]
    print("\n".join(lines + ["known: " + t for t in muted]))
    print("%d new problem(s), %d known" % (len(new), len(muted)))
    summary = os.environ.get("GITHUB_STEP_SUMMARY")
    if summary:
        with open(summary, "a", encoding="utf-8") as f:
            f.write("### Energy feed: %s\n" % ("%d new problem(s)" % len(new) if new else "no new problem"))
            f.writelines("- :x: %s\n" % t for t in new)
            f.writelines("- :warning: %s\n" % t for t in notes)
            f.writelines("- known: %s\n" % t for t in muted)
    return 1 if new else 0


if __name__ == "__main__":
    sys.exit(main())
