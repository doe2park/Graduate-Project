# Walking in the Overlay, and photo detail in the Gaussian — 2026-12-28

Measured on one PC: RTX 2070, Edge, canvas 3840 × 1606 (4K monitor at 150 %), Nov 29 capture, Overlay, held W for 9 s. Not measured:
phones, Mac, Quest.

## Why the Overlay lagged

| Cause | What was done | File |
| --- | --- | --- |
| Every splat was painted over the full 4K canvas from far to near, about 60 layers deep | Painted near to far into a half-float target; finished pixels are masked and skipped; splat corners that cannot change the picture are cut off | `twin/front-composer.mjs` |
| Full resolution while moving | Moving frames are drawn smaller (down to 0.5) and scaled up with Catmull-Rom; the first frame at rest is full size | `scan-splat.html` (`AQ`) |
| BIM layers were merged in blocks of up to 0.4 s | 8 ms slices, then a real frame | `viewer-src/bim-explorer/render-tier.mjs` |
| A layer's thousands of parts and Draco answers arrived in one flood: 0.3–0.5 s without a picture, then one picture per 100 ms | At most 6 ms per frame while the camera moves, 24 ms at rest; only in the Overlay | `twin/frame-queue.mjs` |
| Overlay shaders were compiled at first sight | Compiled before the layer is added | `scan-bim.html` |

| | Before | After |
| --- | --- | --- |
| Walk, everything loaded | 15.3 forward, 12.6 back (frames/s) | 54.5, 55.6 |
| Walk while cells and BIM still load | 17.9 frames/s; 24 long tasks, longest 382 ms | 53.6–54.8 frames/s; 4–5 long tasks, longest pause 101–114 ms |
| Picture at rest against an exact 16-bit picture | 41.6 dB | 49.3 dB |

The first "before" rows were measured at 3840 × 1801. The loaded BIM is identical (every inspection value except one recompute counter;
52 merged arrays byte for byte). It takes about 8 s longer to arrive completely. Switches: `?front=0` old drawing, `?aq=0` no smaller moving frames.
Phones keep the old drawing order until it is measured there.

## Photo detail at rest

The model was trained on small crops, so signs, carpet and wood grain are blurred in it although the published 360° photos show them.
0.4 s after the camera stops within 1.5 m of the walked path, the two nearest photos are fitted to the picture (worker, 6 degrees
of freedom), looked up through the model's own distances and averaged, only where both agree. Appearance only; nothing is measured from it
and nothing is written back. `?photo=0` or the "Photo detail" button turns it off. Code: `twin/photo-detail.mjs`, `photo-pose.mjs`, `photo-pose-worker.mjs`.

Eight views on four floors, the station's own photo held out and then compared: 25.3 → 25.9 dB on average, better in six of
eight; SSIM .855 → .849; fine detail +17 %. Weakest behind glass. On Levels 2 and 3 and B1 it came up in 13 of 24 directions tried; the
others are mostly bare wall or badly modelled corners, where the picture stays as it was. After the first time it appears in
about 1 s; while everything is still loading it took 13 s.

## Finding: photos and model are placed differently

Both come from the same frames of the Nov 29 walk. On the plan they agree within 7 mm in the lecture hall and on Level 1. On Levels 2
and 3 and in the basement they are 13–17 cm apart (median): the photos carry a separate scale of about 0.98 per floor. All photos of the second
walk lean by about 0.7° against the model, which moves them up to about half a metre in height in the basement. Neither placement is surveyed, so this does not
say which is right. Switching between Photo and Gaussian on those floors therefore shifts the view by that much. `twin/photo-stations-2026-11-29.json`
(1,837 of 1,899 photos, median error 5–9 mm) maps one to the other and is used for the photo detail only; made by `scripts/pair_photo_stations.py`.
A new capture needs its own table, or it simply gets no photo detail.

## What would raise the quality further (not done)

1. Train again from larger crops with the paired poses, exposure per photo and more splats near the path. This needs the original frames and a
   long GPU run, and publishing the result needs the owner's approval.
2. Decide on one placement for photos and model, against surveyed points once somebody can be on site.
3. More stations where the model is weakest: Level 3 corridors, glass walls, the basement ends.
