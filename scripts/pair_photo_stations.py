"""Pairs the published 360 photos of a walk with the stations of its Gaussian model -> twin/photo-stations-<date>.json.

Why: both come from the same frames, but the photos were placed floor by floor (raw360_bim.py) and the model with one placement
for the whole walk. On Level 1 and in the lecture hall the two agree within 7 mm on the plan; on Levels 2 and 3 and in the
basement they are 13-17 cm apart, up to half a metre in height, and the photos lean by 0.7 degrees. twin/photo-detail.mjs needs
the place of each photo IN THE MODEL. Nothing else uses this file, and neither placement is surveyed or changed by it.

How: per floor a similarity transform (iterated closest stations, one to one), then for every photo the transform of its
neighbours along the walk. A photo is paired when it lands within 3 cm of a station; the others are left out.

  python scripts/pair_photo_stations.py --index <cells/.../index.json> --photos <panoramas/manifest.json> ... --out twin/photo-stations-2026-11-29.json
"""
import argparse
import json
import re

import numpy as np
from scipy.optimize import linear_sum_assignment

NEAR = 0.03


def similarity(a, b):
    ca, cb = a.mean(0), b.mean(0)
    u, s, vt = np.linalg.svd((a - ca).T @ (b - cb))
    d = np.diag([1, 1, np.sign(np.linalg.det(vt.T @ u.T))])
    r = vt.T @ d @ u.T
    k = (s * np.diag(d)).sum() / ((a - ca) ** 2).sum()
    return r, k, cb - k * r @ ca


def assign(q, stations, reach):
    d = np.linalg.norm(q[:, None] - stations[None], axis=2)
    _, c = linear_sum_assignment(np.minimum(d, reach))
    return stations[c]


def turn(a, b):
    """plan similarity a -> b as one complex number (x + iz); None when the neighbours stand on one spot"""
    z, w = (a[:, [0, 2]] - a[:, [0, 2]].mean(0)) @ [1, 1j], (b[:, [0, 2]] - b[:, [0, 2]].mean(0)) @ [1, 1j]
    s = (np.abs(z) ** 2).sum()
    k = (np.conj(z) * w).sum() / s if s > .5 else None
    return k if k is not None and abs(abs(k) - 1) < .05 else None


def pair(photos, stations):
    """photos: [{id, floor, position}] in walk order, one walk part. Returns paired positions, distances, turn (rad), tilt."""
    p = np.array([x['position'] for x in photos], float)
    floor = np.array([x['floor'] for x in photos])
    q, fits = p.copy(), {}
    for f in dict.fromkeys(floor):
        m = floor == f
        if m.sum() < 6:
            continue
        x = p[m]
        y = x.copy()
        for _ in range(50):
            t = assign(y, stations, 1.)
            e = np.linalg.norm(y - t, axis=1)
            g = e < max(.012, np.quantile(e, .6))
            r, k, v = similarity(x[g], t[g])
            y = k * x @ r.T + v
        q[m] = y
        fits[f] = (np.quantile(np.linalg.norm(y - t, axis=1), .5), r)
    row = min(fits.values(), key=lambda v: v[0])[1][1]          # the lean of the photo placement, from the floor that fits best
    lean = p[:, 0] * row[0] + p[:, 2] * row[2]
    n = len(p)
    yaw = np.zeros(n)
    for step in range(40):
        t = assign(q, stations, .6)
        e = np.linalg.norm(q - t, axis=1)
        new = q.copy()
        for i in range(n):
            w = np.arange(max(0, i - (25 if step < 15 else 12)), min(n, i + (26 if step < 15 else 13)))
            w = w[np.linalg.norm(p[w] - p[i], axis=1) < 8]
            g = w[e[w] <= max(.02, np.quantile(e[w], .7))]
            if len(g) < 5:
                continue
            k = turn(p[g], t[g])
            z = ((p[i, [0, 2]] - p[g][:, [0, 2]].mean(0)) @ [1, 1j]) * (1 if k is None else k)
            new[i] = [t[g, 0].mean() + z.real, p[i, 1] + lean[i] + np.median(t[g, 1] - p[g, 1] - lean[g]), t[g, 2].mean() + z.imag]
            yaw[i] = 0 if k is None else -np.angle(k)
        q = new
    return t, np.linalg.norm(q - t, axis=1), yaw, row


def main():
    a = argparse.ArgumentParser()
    a.add_argument('--index', required=True)
    a.add_argument('--photos', nargs='+', required=True)
    a.add_argument('--out', required=True)
    a = a.parse_args()
    index = json.load(open(a.index, encoding='utf8'))
    stations = np.unique(np.array([[s[0], s[2], s[1]] for c in index['cells'] for s in c['stations']], float), axis=0)
    seen = {}
    for f in a.photos:
        d = json.load(open(f, encoding='utf8'))
        for s in d['stations']:
            seen.setdefault(s['id'], {'id': s['id'], 'floor': f, 'position': s['position']})
    out, parts = {}, {}
    for walk in sorted({i.split('_')[0] for i in seen}):
        photos = sorted((s for i, s in seen.items() if i.split('_')[0] == walk), key=lambda s: int(re.sub(r'\D', '', s['id'].split('_')[1])))
        t, e, yaw, row = pair(photos, stations)
        parts[walk] = [round(float(row[2]), 5), round(float(row[0]), 5)]
        for s, at, d, y in zip(photos, t, e, yaw):
            if d < NEAR:
                # small turn about x, y, z that takes the photo's placement to the model's
                out[s['id']] = [*(round(float(v), 2) for v in at), round(-float(row[2]), 4), round(float(y), 4), round(float(row[0]), 4)]
        for f in dict.fromkeys(s['floor'] for s in photos):
            m = np.array([s['floor'] == f for s in photos])
            move = np.linalg.norm(t[m] - np.array([s['position'] for s in photos])[m], axis=1)
            print(walk, f.replace('\\', '/').split('/')[-3], 'photos', m.sum(), 'paired', int((e[m] < NEAR).sum()), 'distance median %.4f p90 %.4f m' % tuple(np.quantile(e[m], [.5, .9])), 'moved median %.2f max %.2f m' % (np.median(move), move[e[m] < NEAR].max()))
    used = np.array([v[:3] for v in out.values()])
    assert len(np.unique(used, axis=0)) >= len(used) - 2, 'two photos on one station'
    json.dump({'schema': 1, 'capture': index['capture'], 'status': 'appearance only, not surveyed', 'columns': ['x', 'y', 'z', 'turnX', 'turnY', 'turnZ'], 'madeBy': 'scripts/pair_photo_stations.py', 'stations': out},
              open(a.out, 'w', encoding='utf8', newline='\n'), separators=(',', ':'))
    print('wrote', len(out), 'of', len(seen))


if __name__ == '__main__':
    main()
