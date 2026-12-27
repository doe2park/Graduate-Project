#!/usr/bin/env python3
"""repair_history.py -- rebuild data/history day files from what can be proven. Never edits in place.

What is wrong in the stored files (2026-10-15 to the collector fix): sums that lack a meter, two rows a
second apart where one is such a sum, extra logger rows between two marks, and 2026-11-03 07:15 to
11-08 17:15, where runs stored BMO's UTC stamps as Pacific.

Sources of truth, per 15-minute slot:
  - Grimes: the per-meter rows in data/archive/buildings_*.json. All three meters or nothing.
  - every building: --evidence (scripts/history_evidence.py), the complete sums each run wrote.
A stored row is replaced or removed only when one of these proves it wrong. A sum that lacks a meter moves
to the day file's "partial" list. Rows without proof stay and are counted as `unresolved`. Rows from before
a building's current logger stay as they are (`previous_logger`); readers refuse them by the registry.

  python scripts/repair_history.py --data <export>/data --evidence evidence.json              # dry run
  python scripts/repair_history.py --data <export>/data --evidence evidence.json --out fixed  # fixed/history + report
"""
import argparse
import json
import sys
from collections import Counter, defaultdict
from datetime import datetime, timezone
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from energy_rules import (FUTURE, PT, collapse_slots, current_period, is_kw, load_registry, parse_pt,  # noqa: E402
                          slot_of, sum_slots, utc_stamp_to_pt)
from history_evidence import building_rows  # noqa: E402

COUNTS = ("stored_rows", "unchanged", "replaced", "restored", "duplicate_or_extra_dropped", "partial_moved",
          "wrong_clock_dropped", "previous_logger", "unresolved")


def grimes_from_meters(archive, expected):
    """{slot: (ts, kw)}: complete sums of the per-meter rows in the daily archive."""
    rows = {m: {} for m in expected}
    for f in sorted(Path(archive).glob("buildings_????-??-??.json")):
        try:
            snap = json.loads(f.read_text(encoding="utf-8"))
            made = datetime.fromisoformat(snap["generated_at"][:19]).replace(tzinfo=timezone.utc).astimezone(PT).replace(tzinfo=None)
        except (ValueError, KeyError):
            continue
        meters = snap.get("meters") or {}
        last = [parse_pt(((meters.get(m) or {}).get("latest") or {}).get("timestamp")) for m in expected]
        utc = any(t and t > made + FUTURE for t in last)      # the export answered in UTC that day
        for m in expected:
            for p in (meters.get(m) or {}).get("timeseries_kw") or []:
                ts = utc_stamp_to_pt(p.get("t")) if utc else p.get("t")
                if parse_pt(ts) and is_kw(p.get("v")):
                    rows[m][ts] = p["v"]
    sums = sum_slots({m: [(parse_pt(ts), ts, v) for ts, v in got.items()] for m, got in rows.items()}, expected)
    return {slot: (ts, kw) for slot, ts, kw, used in sums if used == expected}


def nearest_mark(slot, a, b):
    """Two proven rows of one slot: the one on the quarter-hour mark (the other is an extra logger row)."""
    return min((v for v in (a, b) if v), key=lambda v: abs(parse_pt(v[0]) - slot))


def repair_building(rows, truth, partial, wrong_clock, start):
    """Stored [(ts, kw)] -> (rows, partial rows, Counter, examples). See the module text for the rules."""
    n, out, moved, examples = Counter({k: 0 for k in COUNTS}), [], [], []
    slots = defaultdict(list)
    for ts, kw in rows:
        t = parse_pt(ts)
        if t:
            slots[slot_of(t)].append((ts, kw))
            n["stored_rows"] += 1

    def note(kind, slot, was, now):
        n[kind] += 1
        if sum(e[0] == kind for e in examples) < 3:
            examples.append([kind, str(slot), was, now])

    for slot in sorted(set(slots) | set(truth)):
        have = slots.get(slot, [])
        if start and slot < start:
            n["previous_logger"] += len(have)
            out += have
            continue
        if slot in truth:
            ts, kw = truth[slot]
            if not have:
                note("restored", slot, None, kw)
            else:
                n["duplicate_or_extra_dropped"] += len(have) - 1
                if any(abs(v - kw) <= 0.15 for _, v in have):
                    n["unchanged"] += 1
                else:
                    note("replaced", slot, have, kw)
            out.append((ts, kw))
            continue
        keep = []
        for ts, kw in have:
            if ts in wrong_clock:
                note("wrong_clock_dropped", slot, kw, None)
            elif ts in partial and abs(partial[ts][0] - kw) <= 0.15:
                note("partial_moved", slot, kw, partial[ts][1])
                moved.append([ts, kw, partial[ts][1]])
            else:
                keep.append((ts, kw))
        one, _ = collapse_slots(keep)
        n["duplicate_or_extra_dropped"] += len(keep) - len(one)
        for _, ts, kw in one:
            note("unresolved", slot, kw, None)
            out.append((ts, kw))
    return sorted(out, key=lambda r: parse_pt(r[0])), moved, n, examples


def repair(data, registry, ev=None):
    """-> ({date: day file}, report)."""
    days, stored = {}, defaultdict(list)
    for f in sorted((data / "history").glob("????-??-??.json")):
        days[f.stem] = json.loads(f.read_text(encoding="utf-8"))
        for bid, rows in (days[f.stem].get("buildings") or {}).items():
            stored[bid] += [(r[0], r[1]) for r in rows]
    first, last = min(days), max(days)
    fixed = {d: {} for d in days}
    parts = {d: {bid: list(r) for bid, r in (day.get("partial") or {}).items()} for d, day in days.items()}
    report = {}
    for bid, rows in sorted(stored.items()):
        p = current_period(registry, bid)
        if p is None:                     # not in the feed (left over from a reverted mapping): not touched
            report[bid] = {"not_in_registry": len(rows)}
            for ts, kw in rows:
                fixed[ts[:10]].setdefault(bid, []).append([ts, kw])
            continue
        start = parse_pt(p.get("valid_from"))
        truth, partial, wrong = {}, {}, set()
        if ev:
            got = building_rows(ev, bid, p["mac"], p["expected"])
            truth = {s: (ts, kw) for s, ts, kw in collapse_slots(list(got["complete"].items()))[0]}
            partial = got["partial"]
            wrong = {ts for ts, ws in ev["writes"].get(bid, {}).items() if str(ws[-1][3]) in (ev.get("clock_errors") or {})}
        if bid == "grimes":
            for s, v in grimes_from_meters(data / "archive", p["expected"]).items():
                truth[s] = nearest_mark(s, v, truth.get(s))
        truth = {s: v for s, v in truth.items() if first <= v[0][:10] <= last}
        new, moved, n, examples = repair_building(rows, truth, partial, wrong, start)
        for ts, kw in new:
            fixed.setdefault(ts[:10], {}).setdefault(bid, []).append([ts, kw])
        for r in moved:
            parts.setdefault(r[0][:10], {}).setdefault(bid, []).append(r)
        report[bid] = {**{k: n[k] for k in COUNTS}, "rows_after": len(new), "examples": examples}
    out = {}
    for d, buildings in fixed.items():
        out[d] = {**days.get(d, {}), "date": d, "timezone": "America/Los_Angeles", "buildings": buildings,
                  "repaired": {"by": "scripts/repair_history.py", "registry_version": registry.get("version"), "git_evidence": bool(ev)}}
        out[d].pop("partial", None)
        if parts.get(d):
            out[d]["partial"] = parts[d]
    total = Counter()
    for r in report.values():
        total.update({k: v for k, v in r.items() if isinstance(v, int)})
    return out, {"_schema": "history-repair/1", "generated_at": datetime.now(timezone.utc).strftime("%Y-%m-%d %H:%M:%S"),
                 "days": [first, last], "git_evidence": bool(ev), "totals": dict(total), "buildings": report}


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    ap.add_argument("--data", required=True, type=Path, help="folder holding history/ and archive/ (read only)")
    ap.add_argument("--evidence", type=Path, help="output of scripts/history_evidence.py")
    ap.add_argument("--registry", type=Path)
    ap.add_argument("--out", type=Path, help="write <out>/history/*.json and <out>/repair_report.json; default: dry run")
    ap.add_argument("--report", type=Path, help="also write the report here (works in a dry run)")
    a = ap.parse_args(argv)
    src = a.data.resolve()
    if a.out and (a.out.resolve() == src or src in a.out.resolve().parents or a.out.resolve() in src.parents):
        raise SystemExit("--out must be a separate folder: the source is never edited")
    ev = json.loads(a.evidence.read_text(encoding="utf-8")) if a.evidence else None
    days, report = repair(a.data, load_registry(a.registry), ev)
    text = json.dumps(report, indent=1, ensure_ascii=False)
    if a.out:
        (a.out / "history").mkdir(parents=True, exist_ok=True)
        for d, day in days.items():
            (a.out / "history" / (d + ".json")).write_text(json.dumps(day, separators=(",", ":")), encoding="utf-8", newline="\n")
        index = a.data / "history" / "index.json"
        if index.exists():
            (a.out / "history" / "index.json").write_bytes(index.read_bytes())
        (a.out / "repair_report.json").write_text(text + "\n", encoding="utf-8", newline="\n")
    if a.report:
        a.report.write_text(text + "\n", encoding="utf-8", newline="\n")
    print(("wrote %s: " % a.out if a.out else "dry run, nothing written: ") + json.dumps(report["totals"]))
    return report


if __name__ == "__main__":
    main()
