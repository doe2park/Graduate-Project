"""scripts/placements.py: same numbers as the definition, own files outside it, and disagreements are reported."""
import copy
import hashlib
import json
import sys
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / 'scripts'))
import placements as P  # noqa: E402

MAY = 'alignment-analysis/accepted-registration.json'


class Placements(unittest.TestCase):
    def setUp(self):
        self.doc = P.load()

    def test_checkout_agrees(self):
        checked, problems = P.check()
        self.assertIn(MAY, checked); self.assertEqual(problems, [])

    def test_listed_file_comes_from_the_definition(self):
        for path in (MAY, ROOT / MAY):
            r = P.registration(path)
            self.assertEqual(r['translation'], self.doc['captures'][0]['translation']); self.assertEqual(r['status'], 'geometry-registered')

    def test_a_file_outside_the_definition_is_read(self):
        with tempfile.TemporaryDirectory() as d:
            f = Path(d) / MAY; f.parent.mkdir(parents=True)
            f.write_text(json.dumps({'rotationYDegrees': 5, 'translation': [1, 2, 3]}), encoding='utf-8')
            self.assertEqual(P.registration(f)['rotationYDegrees'], 5); self.assertEqual(P.registration(MAY, d)['rotationYDegrees'], 5)

    def online(self, change=None):
        """Runs the online check against made-up published files; no network."""
        table = {k: v for k, v in json.loads((ROOT / self.doc['knownOffsets'][0]['table']).read_text(encoding='utf-8'))['stations'].items()}
        with tempfile.TemporaryDirectory() as d:
            d = Path(d); doc = copy.deepcopy(self.doc); files = {}
            for e in doc['captures']:
                for f in e['files']:
                    body = json.dumps(P.for_file(doc, f['path'])).encode(); f['sha256'] = hashlib.sha256(body).hexdigest(); files[P.site_url(f['path'])] = body
                    if 'floor' in f:
                        ids = list(table)[:20]
                        files[P.site_url(f['path'].replace('registration.json', 'panoramas/manifest.json'))] = json.dumps(
                            {'stations': [{'id': i, 'position': [table[i][0] - .3, table[i][1] - .1, table[i][2] - .4]} for i in ids]}).encode()
                        doc['knownOffsets'][0]['floors'][f['floor']] = {'stations': 20, 'horizontalMedianM': .5, 'verticalMedianM': .1}
            for p in (P.PATH, doc['knownOffsets'][0]['table']):
                (d / p).parent.mkdir(parents=True, exist_ok=True)
            (d / P.PATH).write_text(json.dumps(doc), encoding='utf-8')
            (d / doc['knownOffsets'][0]['table']).write_text(json.dumps({'stations': table}), encoding='utf-8')
            if change:
                change(files)
            return P.check(d, online=True, get=files.__getitem__)[1]

    def test_online_check(self):
        self.assertEqual(self.online(), [])
        url = P.site_url('/grimes-photos-1129-b/L2/registration.json')

        def moved(files):
            files[url] = json.dumps({**json.loads(files[url]), 'translation': [0, 0, .1]}).encode()
        out = self.online(moved)
        self.assertTrue(any('translation' in x for x in out)); self.assertTrue(any('sha256' in x for x in out))
        self.assertEqual(P.site_url('scan-assets/captures/2026-10-18/registration.json'), 'https://doe2park.github.io/grimes-scans/captures/2026-10-18/registration.json')


if __name__ == '__main__':
    unittest.main()
