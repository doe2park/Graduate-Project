#!/usr/bin/env python3
"""build_meter_registry.py -- write data/meter_registry.json from what the repo and the data branch show.

Per building: which logger (MAC) and meters stood behind its rows, from when to when, and on what
evidence. Readers use it so that data from before a change of logger never enters a baseline.
  - periods          data/archive snapshots and history_evidence.py (one entry per logger / meter set)
  - expected meters  the configured ids that exist on the logger with a kW column, per
                     data/bmo_channels_report.json. Many entries still list the 3/76/77 template.
  - whole_building   "no" only when the channel report itself names another meter as the main, or names
                     ours as a submeter; "yes" only for Grimes; otherwise "unknown"
  - excluded_periods stretches where the stored rows differ from what the runs prove
  - candidates       the named mains of commit 47b2cbdf (reverted). Unverified. Nothing reads them as live.

  python scripts/build_meter_registry.py --data <export>/data --evidence evidence.json \\
      --candidates 47b2cbdf_bmo_fetch_campus.py --out data/meter_registry.json
"""
import argparse
import ast
import json
import sys
from collections import defaultdict
from datetime import timedelta
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(Path(__file__).resolve().parent))
from energy_rules import SLOT, TS_FMT, collapse_slots, parse_pt, slot_of  # noqa: E402
from history_evidence import building_rows  # noqa: E402

# Column names in data/bmo_channels_report.json that show our meters are not the whole building.
NOT_WHOLE = {
    "northgate": ("3", "ATT Submeter Demand (kW)", "Meter 3 is BMO's 'ATT Submeter'; the building main is a separate channel on device 250"),
    "wurster": ("250", "Wurster Main Electric Demand (kW)", "Device 250 carries 'Wurster Main Electric'; meter 3 is a submeter"),
    "stanley": ("250", "Main # 1 Demand (kW)", "Device 250 carries Main #1 to #4; meters 48/63/76 are not the mains"),
    "boalt": ("250", "West Elec Meter Demand (kW)", "Device 250 carries a separate West electric meter that is not in this sum"),
}
GRIMES_ROLES = {"3": "Roof Electric, 480 V (rooftop mechanical)", "76": "480/277 V feeder, end uses not verified",
                "77": "208/120 V feeder, end uses not verified"}


def literal_buildings(path):
    for node in ast.parse(Path(path).read_text(encoding="utf-8")).body:
        if isinstance(node, ast.Assign) and getattr(node.targets[0], "id", "") == "BUILDINGS":
            return ast.literal_eval(node.value)
    raise SystemExit("no BUILDINGS list in %s" % path)


def kw_meters(report, mac):
    dev = (report.get("devices") or {}).get(mac) or {}
    return {m: v["columns"] for m, v in (dev.get("meters") or {}).items()
            if any("kw" in c.lower() and "kwh" not in c.lower() for c in v["columns"])}


def archive_changes(data):
    """{bid: [(date, mac, meter string)]}: each change seen in the daily archive snapshots."""
    out = defaultdict(list)
    for f in sorted((data / "archive").glob("????-??-??.json")):
        try:
            snap = json.loads(f.read_text(encoding="utf-8"))
        except ValueError:
            continue
        for bid, b in (snap.get("buildings") or {}).items():
            if b.get("kw") is None:
                continue
            if not out[bid] or out[bid][-1][1] != b.get("mac"):
                out[bid].append((b.get("timestamp"), b.get("mac"), {b.get("meter")}))
            else:
                out[bid][-1][2].add(b.get("meter"))
    return out


def clean_from(ev, bid, mac, expected, configured):
    """First slot after the last row written by another logger or with meters outside the configuration."""
    last = None
    for ts, ws in ev["writes"].get(bid, {}).items():
        for _, meters, wmac, _ in ws:
            if wmac != mac or set(str(meters or "").split("+")) - set(configured):
                last = max(last or "", ts)
    return (slot_of(parse_pt(last)) + SLOT).strftime(TS_FMT) if last else None


def bad_stretches(stored, good, gap=timedelta(hours=3)):
    """[(from, to, n)] where the collapsed stored rows differ from the proven ones (or have no proof)."""
    truth = {s: kw for s, _, kw in collapse_slots(list(good.items()))[0]}
    bad = [s for s, _, kw in collapse_slots(stored)[0] if abs(truth.get(s, -1e9) - kw) > 0.15]
    out = []
    for s in bad:
        if out and s - out[-1][1] <= gap:
            out[-1][1], out[-1][2] = s, out[-1][2] + 1
        else:
            out.append([s, s, 1])
    return out


def build(data, ev, live, cands, version):
    report = json.loads((data / "bmo_channels_report.json").read_text(encoding="utf-8"))
    owners = {mac: d.get("name") for mac, d in (report.get("devices") or {}).items()}
    named = {c["mac"]: c["name"] for c in cands}
    changes, buildings, bad = archive_changes(data), {}, {}
    stored = defaultdict(list)
    for f in sorted((data / "history").glob("????-??-??.json")):
        for bid, rows in (json.loads(f.read_text(encoding="utf-8")).get("buildings") or {}).items():
            stored[bid] += [(r[0], r[1]) for r in rows]
    for b in live:
        bid, mac, conf = b["id"], b["mac"], [str(m) for m in b["meters"]]
        cols = kw_meters(report, mac)
        expected = [m for m in conf if m in cols] or conf
        start = clean_from(ev, bid, mac, expected, conf)
        periods = []
        for since, old, meters in changes.get(bid, []):
            if old == mac:
                continue
            owner = owners.get(old) or named.get(old)
            periods.append({
                "mac": old, "valid_from": since, "valid_to": start,
                "meters": [{"id": m, "role": "not documented"} for m in sorted({x for s in meters if s for x in s.split("+")})],
                "expected": [], "whole_building": "no", "verified": bool(owners.get(old)),
                "scope_note": "Rows of this period came from a logger that is not listed under this building"
                              + (" (BMO name: %s)" % owner if owner else ""),
                "evidence": ["data/archive snapshots carry this MAC",
                             "logger audit of 2026-10-23 (comment above BUILDINGS in bmo_fetch_campus.py) replaced it"],
            })
        first = changes.get(bid, [])
        since = start or next((c[0] for c in first if c[1] == mac), None)
        note, whole = None, "unknown"
        proof = NOT_WHOLE.get(bid)
        ev_text = ["logger audit of 2026-10-23 against BMO's AcquiSuite inventory (comment above BUILDINGS)",
                   "data/bmo_channels_report.json %s" % report.get("generated_at")]
        if proof:
            dev = ((report["devices"].get(mac) or {}).get("meters") or {}).get(proof[0]) or {}
            if proof[1] in dev.get("columns", []):
                whole, note = "no", proof[2]
                ev_text.append("channel report: device %s column '%s'" % proof[:2])
        if bid == "grimes":
            whole = "yes"
            ev_text += ["data/design_model.json: three parallel feeders, no double counting (2026-07-24)",
                        "2026-12-09 05:45 PT: meter 3 = 102.3 kW while 76 = 26 and 77 = 25 kW, so 3 is not a submeter of either"]
        absent = [m for m in conf if m not in expected]
        periods.append({
            "mac": mac, "valid_from": since, "valid_to": None,
            "meters": [{"id": m, "role": GRIMES_ROLES.get(m, "not documented") if bid == "grimes" else "not documented",
                        "kw_column": next((c for c in cols.get(m, []) if "kw" in c.lower() and "kwh" not in c.lower()), None)}
                       for m in expected],
            "expected": expected, "configured_but_absent": absent,
            "whole_building": whole, "verified": bid == "grimes", "scope_note": note, "evidence": ev_text,
        })
        buildings[bid] = {"name": b["name"], "periods": periods}
        if start is None and not stored.get(bid):
            continue
        rows = [(ts, kw) for ts, kw in stored.get(bid, []) if not start or ts >= start]
        if not rows:
            continue
        good = building_rows(ev, bid, mac, expected)["complete"]
        n_slots = len(collapse_slots(rows)[0])
        spans = bad_stretches(rows, good)
        if sum(n for _, _, n in spans) > 0.5 * n_slots:
            bad[bid] = None                      # no usable stretch: the sum has lacked a meter throughout
        else:
            bad[bid] = [x for x in spans if x[2] >= 3]
    periods = []
    whole_time = sorted(b for b, v in bad.items() if v is None)
    if whole_time:
        periods.append({"from": min(buildings[b]["periods"][-1]["valid_from"] or "2026-10-15 00:00:00" for b in whole_time),
                        "to": None, "buildings": whole_time,
                        "reason": "most stored sums lack an expected meter"})
    clock = sorted(int(k) for k in ev.get("clock_errors") or {})
    lo = hi = None
    if clock:
        stamps = [ts for rows in ev["writes"].values() for ts, ws in rows.items() if any(str(w[3]) in ev["clock_errors"] for w in ws)]
        lo, hi = slot_of(parse_pt(min(stamps))), slot_of(parse_pt(max(stamps)))
        periods.append({"from": lo.strftime(TS_FMT), "to": hi.strftime(TS_FMT), "buildings": "all",
                        "reason": "stored with UTC stamps (8 h late); runs %s to %s UTC" % (ev["runs"][clock[0]][0], ev["runs"][clock[-1]][0])})
    for bid, spans in sorted(bad.items()):
        for a, b, n in spans or []:
            if lo and lo <= a and b <= hi + timedelta(hours=1):
                continue
            periods.append({"from": (a - SLOT / 2).strftime(TS_FMT), "to": (b + SLOT / 2).strftime(TS_FMT), "buildings": [bid],
                            "reason": "%d stored rows differ from the complete sums the runs prove" % n})
    return {
        "_schema": "meter-registry/1",
        "_doc": "Logger and meter identity per building. Generated by scripts/build_meter_registry.py; times are naive "
                "America/Los_Angeles. `periods` with valid_to null is current. `excluded_periods` apply to data/history files "
                "without a `repaired` key. `candidates` are unverified and are not used by the collector.",
        "version": version,
        "generated_from": {"runs": len(ev["runs"]), "last_run_utc": ev["runs"][-1][0], "channel_report": report.get("generated_at")},
        "buildings": buildings,
        "excluded_periods": periods,
        "candidates": [{"building": c["id"], "name": c["name"], "mac": c["mac"], "meters": c["meters"],
                        **({"pulse": c["pulse"]} if c.get("pulse") else {}), "basis": c.get("basis") or None,
                        **({"note": c["note"]} if c.get("note") else {}),
                        "source": "commit 47b2cbdf (2026-10-24, reverted)", "verified": False} for c in cands],
    }


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    ap.add_argument("--data", required=True, type=Path)
    ap.add_argument("--evidence", required=True, type=Path)
    ap.add_argument("--candidates", required=True, type=Path, help="bmo_fetch_campus.py as of commit 47b2cbdf")
    ap.add_argument("--out", type=Path, default=ROOT / "data" / "meter_registry.json")
    ap.add_argument("--version", type=int, default=1)
    a = ap.parse_args(argv)
    reg = build(a.data, json.loads(a.evidence.read_text(encoding="utf-8")),
                literal_buildings(ROOT / "bmo_fetch_campus.py"), literal_buildings(a.candidates), a.version)
    a.out.write_text(json.dumps(reg, indent=1, ensure_ascii=False) + "\n", encoding="utf-8", newline="\n")
    print("%d buildings, %d excluded periods, %d candidates" % (len(reg["buildings"]), len(reg["excluded_periods"]), len(reg["candidates"])))


if __name__ == "__main__":
    main()
