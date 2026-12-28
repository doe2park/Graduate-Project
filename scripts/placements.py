#!/usr/bin/env python3
"""Reads buildings/grimes/placements.json, the one definition of where each capture is placed on the BIM.

registration(path, root) is the Python side of twin/placements.js: the placement the definition holds for a registration
file. A file the definition does not list (local captures, candidates) is read as before.

    python scripts/placements.py            # definition is valid; copies in this checkout agree with it
    python scripts/placements.py --fetch    # also downloads the published copies and photo manifests and compares

Standard library only. The published registration files are never written: they are compared.
"""
import argparse
import hashlib
import json
import math
import statistics
import sys
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
SCHEMA, PATH = 'grimes-placements/1', 'buildings/grimes/placements.json'
CAPTURE_STATUSES = ('surveyed', 'geometry-registered', 'project-frame-provisional')
SITE = 'https://doe2park.github.io'


def read(path):
    return json.loads(Path(path).read_text(encoding='utf-8'))


def holder(doc, entry):
    """The entry with the numbers: itself, or the one it borrows from (one step only)."""
    if 'sameAs' not in entry:
        return entry
    if 'translation' in entry or 'rotationYDegrees' in entry:
        raise ValueError(f"placement {entry['id']} has sameAs and its own numbers")
    found = [e for e in doc['captures'] if e['id'] == entry['sameAs'] and 'sameAs' not in e]
    if not found:
        raise ValueError(f"placement {entry['id']} borrows from an unknown entry")
    return found[0]


def load(root=ROOT):
    doc = read(Path(root) / PATH)
    if doc.get('schema') != SCHEMA or not doc.get('captures'):
        raise ValueError('unsupported placement definition')
    ids, paths = set(), set()
    for e in doc['captures']:
        h = holder(doc, e)
        if e['id'] in ids or e['status'] not in CAPTURE_STATUSES or not e.get('source') or not e.get('files'):
            raise ValueError(f"placement {e['id']}: unique id, status, source and files are required")
        if not all(math.isfinite(v) for v in [h['rotationYDegrees'], *h['translation']]) or len(h['translation']) != 3 or h['scale'] != 1:
            raise ValueError(f"placement {e['id']}: finite yaw, XYZ translation and scale 1 are required")
        ids.add(e['id'])
        for f in e['files']:
            if f['path'] in paths:
                raise ValueError(f"registration file listed twice: {f['path']}")
            paths.add(f['path'])
    return doc


def for_file(doc, path):
    for e in doc['captures']:
        if any(f['path'] == path for f in e['files']):
            h = holder(doc, e)
            return {'rotationYDegrees': h['rotationYDegrees'], 'translation': list(h['translation']), 'scale': 1,
                    'status': e['status'], 'captureDate': e['capture'], 'source': e['source']}
    return None


def registration(path, root=ROOT):
    """Placement for a registration file (absolute, or relative to root). Listed files come from the definition."""
    path, root = Path(path), Path(root)
    full = path if path.is_absolute() else root / path
    try:
        name = full.resolve().relative_to(ROOT).as_posix()
    except ValueError:
        name = None          # another checkout or a test folder: its own file counts
    return (for_file(load(), name) if name else None) or read(full)


def compare(doc, path, copy):
    """Differences between a registration file and the definition."""
    want = for_file(doc, path)
    return [f'{path}: {k} is {copy.get(k)!r}, the definition has {want[k]!r}'
            for k in ('rotationYDegrees', 'translation', 'scale', 'status') if copy.get(k, 1 if k == 'scale' else None) != want[k]]


def site_url(path):
    if path.startswith('/'):
        return SITE + path
    rest = path[len('scan-assets/'):]
    return f"{SITE}/{'grimes-scan-media' if rest.split('/')[0] in ('gaussian', 'panoramas') else 'grimes-scans'}/{rest}"


def fetch(url):
    with urllib.request.urlopen(urllib.request.Request(url, headers={'User-Agent': 'placement-check'}), timeout=60) as r:
        return r.read()


def offsets(stations, table):
    """Medians of table position minus station position (metres): count, horizontal, vertical."""
    d = [[b - a for a, b in zip(s['position'], table[s['id']])] for s in stations if s['id'] in table]
    return len(d), statistics.median(math.hypot(x[0], x[2]) for x in d), statistics.median(x[1] for x in d)


def check(root=ROOT, online=False, get=fetch):
    doc, problems, checked = load(root), [], []
    for e in doc['captures']:
        for f in e['files']:
            local = None if f['path'].startswith('/') else Path(root) / f['path']
            if local and local.exists():
                problems += compare(doc, f['path'], read(local)); checked.append(f['path'])
            if online and not (local and not f['path'].startswith('scan-assets/')):
                raw = get(site_url(f['path'])); checked.append(site_url(f['path']))
                problems += compare(doc, f['path'], json.loads(raw))
                if hashlib.sha256(raw).hexdigest() != f['sha256']:
                    problems.append(f"{f['path']}: the published file changed since it was recorded (sha256)")
    if online:
        for k in doc['knownOffsets']:
            table = read(Path(root) / k['table'])['stations']
            files = {f['floor']: f['path'] for e in doc['captures'] for f in e['files'] if 'floor' in f}
            for floor, want in k['floors'].items():
                n, h, v = offsets(json.loads(get(site_url(files[floor].replace('registration.json', 'panoramas/manifest.json'))))['stations'], table)
                checked.append(f'offset {floor}')
                if n != want['stations'] or abs(h - want['horizontalMedianM']) > .001 or abs(v - want['verticalMedianM']) > .001:
                    problems.append(f'{k["id"]} {floor}: measured {n} stations, {h:.3f} m, {v:.3f} m; recorded {want}')
    return checked, problems


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument('--fetch', action='store_true', help='also compare the published copies (downloads about 1.5 MB)')
    checked, problems = check(online=ap.parse_args().fetch)
    print('\n'.join(problems) if problems else f'{len(checked)} checks agree with {PATH}')
    return 1 if problems else 0


if __name__ == '__main__':
    sys.exit(main())
