#!/usr/bin/env python3
"""history_evidence.py -- which collector run wrote each stored row, from the data branch's own git history.

The day files hold [timestamp, kW] only. Every collector run is one commit of
campus_energy.json (logger and responding meters of that run) and
campus_energy_history.json (the last 24 h of rows), so the commits show who wrote a
row, with which meters, and whether a later run changed it.

It also finds runs whose export carried the wrong clock. From 2026-11-04 15:15 UTC to
2026-11-08 17:16 UTC BMO answered with UTC stamps although Pacific was asked for, so rows
were stored 8 h late. The proof is in the run itself: most buildings' newest row lies hours
after the moment the run was made.

Needs the full data branch, for example (about 90 MB):
  git clone --bare --single-branch --branch data <repo url> data.git
  python scripts/history_evidence.py --git-dir data.git --out evidence.json
Read-only on the repository. Used by build_meter_registry.py and repair_history.py.
"""
import argparse
import json
import statistics
import subprocess
import sys
from collections import defaultdict
from datetime import datetime, timezone
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from energy_rules import PT, parse_pt, utc_stamp_to_pt  # noqa: E402


def runs_of(git_dir, ref):
    log = subprocess.run(["git", "-C", git_dir, "log", "--reverse", "--format=%H", ref, "--", "data/campus_energy.json"],
                         capture_output=True, text=True, check=True).stdout.split()
    cat = subprocess.Popen(["git", "-C", git_dir, "cat-file", "--batch"], stdin=subprocess.PIPE, stdout=subprocess.PIPE)

    def read(spec):
        cat.stdin.write((spec + "\n").encode())
        cat.stdin.flush()
        head = cat.stdout.readline().split()
        if head[-1] == b"missing":
            return None
        body = cat.stdout.read(int(head[2]))
        cat.stdout.read(1)
        try:
            return json.loads(body)
        except ValueError:
            return None

    for c in log:
        feed, hist = read(c + ":data/campus_energy.json"), read(c + ":data/campus_energy_history.json")
        if isinstance(feed, dict) and isinstance(hist, dict) and feed.get("buildings"):
            yield c, feed, hist
    cat.stdin.close()
    cat.wait()


def collect(runs):
    """-> {"runs": [[generated_at, commit]], "writes": {bid: {ts: [[kw, meters, mac, run index]]}}}"""
    writes, out_runs, prev = defaultdict(dict), [], {}
    for commit, feed, hist in runs:
        i = len(out_runs)
        out_runs.append([feed.get("generated_at"), commit])
        for bid, rows in hist.items():
            cur = {e["ts"]: e["kw"] for e in rows or [] if e.get("ts") and e.get("kw") is not None}
            old, b = prev.get(bid, {}), feed["buildings"].get(bid) or {}
            for ts, kw in cur.items():
                if old.get(ts) != kw:
                    writes[bid].setdefault(ts, []).append([kw, b.get("meter"), b.get("mac"), i])
            prev[bid] = cur
    return {"runs": out_runs, "writes": writes}


def clock_errors(ev):
    """{run index: hours the stamps are ahead of Pacific}: over half of a run's buildings end in the future."""
    newest = defaultdict(dict)
    for bid, rows in ev["writes"].items():
        for ts, ws in rows.items():
            t = parse_pt(ts)
            for w in ws:
                if t and t > newest[w[3]].get(bid, datetime.min):
                    newest[w[3]][bid] = t
    out = {}
    for i, last in newest.items():
        now = parse_pt(ev["runs"][i][0]).replace(tzinfo=timezone.utc).astimezone(PT).replace(tzinfo=None)
        ahead = [(t - now).total_seconds() / 3600 for t in last.values()]
        future = [h for h in ahead if h > 0.1]
        if len(future) * 2 > len(ahead):
            out[i] = round(statistics.median(future))
    return out


def building_rows(ev, bid, mac, expected):
    """Every write of one building, sorted by what the run itself says about it.

    -> {"complete": {true ts: kw}, "partial": {true ts: (kw, meters)}, "other": n}. `complete` needs the
    building's current logger and exactly the expected meters; stamps of wrong-clock runs are converted.
    The first complete write of a timestamp is kept: a meter's stored row does not change afterwards."""
    clock, want = ev.get("clock_errors") or {}, set(expected)
    complete, converted, partial, other = {}, {}, {}, 0
    for ts, ws in ev["writes"].get(bid, {}).items():
        for kw, meters, wmac, i in ws:
            if wmac != mac:
                other += 1
                continue
            wrong = str(i) in clock
            true_ts = utc_stamp_to_pt(ts) if wrong else ts
            got = set(str(meters or "").split("+")) - {""}
            if got == want:
                (converted if wrong else complete).setdefault(true_ts, kw)
            elif got and got < want:
                partial[true_ts] = (kw, meters)
            else:
                other += 1
    for ts, kw in converted.items():
        complete.setdefault(ts, kw)
    return {"complete": complete, "partial": partial, "other": other}


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    ap.add_argument("--git-dir", required=True)
    ap.add_argument("--ref", default="data")
    ap.add_argument("--out", required=True)
    a = ap.parse_args(argv)
    ev = collect(runs_of(a.git_dir, a.ref))
    ev["clock_errors"] = {str(k): v for k, v in clock_errors(ev).items()}
    Path(a.out).write_text(json.dumps(ev, separators=(",", ":")), encoding="utf-8")
    bad = sorted(int(k) for k in ev["clock_errors"])
    print("%d runs, %d buildings, runs with a wrong export clock: %s" % (
        len(ev["runs"]), len(ev["writes"]),
        "%d (%s to %s UTC)" % (len(bad), ev["runs"][bad[0]][0], ev["runs"][bad[-1]][0]) if bad else "none"))


if __name__ == "__main__":
    main()
