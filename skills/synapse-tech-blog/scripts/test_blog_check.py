"""Run with python3 scripts/test_blog_check.py."""
import json
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest


class BlogCheck(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name)

    def scan(self, text, expected=0, *, ext='md', ledger=None, strict=False):
        article = self.root / ('draft.' + ext)
        article.write_text(text, encoding='utf-8')
        cmd = [sys.executable, str(Path(__file__).with_name('blog_check.py')), str(article)]
        if ledger is not None:
            path = self.root / 'claims.json'
            path.write_text(json.dumps(ledger), encoding='utf-8')
            cmd += ['--ledger', str(path)]
        if strict:
            cmd.append('--strict')
        p = subprocess.run(cmd, capture_output=True, encoding='utf-8')
        self.assertEqual(p.returncode, expected, p.stderr + p.stdout)
        return json.loads(p.stderr or p.stdout)

    def test_no_silent_skip(self):
        self.scan('# Heading only\n', 1)
        self.scan('<title>A</title><script>document.write("x")</script>', 1, ext='html')
        self.scan('text', 2, ext='txt')
        self.scan('# T\nbody', 2, ledger={})

    def test_static_html(self):
        ok = '<h1>A</h1><p id="ok">text <a href="#ok">local</a></p>'
        self.assertTrue(self.scan(ok, ext='html')['body_blocks'])
        bad = ok + '<p id="ok"><a href="#lost">x</a><img src="./lost.png"></p>'
        self.assertEqual(len(self.scan(bad, 1, ext='html')['errors']), 3)

    def test_signals(self):
        sample = '# T\nD 读完，源块必然可以立即复用。\n所有场景吞吐翻倍。\n~~~\n100 ms\n~~~'
        self.assertEqual(len(self.scan(sample, 1, strict=True)['candidates']), 2)
        self.scan('# T\ntext [ref](missing.md)\n![pic](absent.svg)', 1)

    def test_ledger(self):
        draft = '# T\n[trace](https://example.org/run) reports 12 ms.'
        row = dict(id='A', quote='reports 12 ms', evidence='https://example.org/run',
                   note='single run', status='supported')
        ledger = dict(sha256=self.scan(draft)['sha256'], claims=[row])
        self.scan(draft, ledger=ledger, strict=True)
        self.scan(draft + ' updated', 1, ledger=ledger)
        self.scan(draft, 1, ledger=dict(ledger, claims=[dict(row, quote='lost')]))
        self.scan(draft, 1, ledger=dict(ledger, claims=[dict(row, status='contradicted')]))
        self.scan(draft, 2, ledger=dict(ledger, claims=[row, row]))
        self.scan(draft, 1, ledger=dict(ledger, claims=[dict(row, status='partial')]), strict=True)


if __name__ == '__main__':
    unittest.main()
