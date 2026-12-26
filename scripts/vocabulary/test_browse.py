"""Tests for browse.py — offline vocabulary explorer generator."""

import os
import re
import sys
import tempfile
import time
import unittest
from pathlib import Path

import browse

DOCS_HEADER = ["document_id", "title", "revision", "pages", "nonblank",
               "characters"]
TERMS_HEADER = ["term_id", "pos", "lemma", "frequency", "documents",
                "forms", "status", "candidates"]
MATCHES_HEADER = ["term_id", "curie", "label", "relation", "matched_form"]
COUNTS_HEADER = ["term_id", "document_id", "frequency"]


def write_tsv(path, header, rows):
    lines = ["\t".join(header)]
    for row in rows:
        lines.append("\t".join(str(c) for c in row))
    Path(path).write_text("\n".join(lines) + "\n", encoding="utf-8")


def build_office_corpus(directory):
    """Synthetic office corpus: 4 terms, 3 docs, ambiguous matches."""
    write_tsv(directory / "documents.tsv", DOCS_HEADER, [
        ("d1", "Q3 Budget Memo", "rev 3", 12, 4800, 30120),
        ("d2", "Team Meeting Notes", "rev 7", 4, 1500, 9100),
        ("d3", "HR Handbook", "rev 1", 40, 22000, 131000),
    ])
    write_tsv(directory / "terms.tsv", TERMS_HEADER, [
        ("t1", "NOUN", "report", 14, 3, "report; reports; reported",
         "ambiguous", 2),
        ("t2", "NOUN", "meeting", 9, 2, "meeting; meetings", "single", 1),
        ("t3", "VERB", "agenda", 2, 1, "agendised", "unmatched", 0),
        ("t4", "PROPN", "Bonuses Board", 5, 1, "Bonuses Board", "single", 1),
    ])
    write_tsv(directory / "matches.tsv", MATCHES_HEADER, [
        ("t1", "skos:Concept", "financial report", "exact", "report"),
        ("t1", "foaf:Document", "quarterly report", "broad", "reports"),
        ("t2", "skos:Concept", "team meeting", "exact", "meeting"),
        ("t4", "org:Unit", "Bonuses Board", "exact", "Bonuses Board"),
    ])
    write_tsv(directory / "counts.tsv", COUNTS_HEADER, [
        ("t1", "d1", 8), ("t1", "d2", 4), ("t1", "d3", 2),
        ("t2", "d2", 6), ("t2", "d3", 3),
        ("t3", "d1", 2),
        ("t4", "d3", 5),
    ])


class CorpusMixin(unittest.TestCase):
    def setUp(self):
        self._tmp = tempfile.TemporaryDirectory()
        self.dir = Path(self._tmp.name)
        self.addCleanup(self._tmp.cleanup)
        build_office_corpus(self.dir)
        self.out = self.dir / "out.html"


class CliTests(CorpusMixin):
    def test_generates_selfcontained_html(self):
        rc = browse.main([str(self.dir), str(self.out)])
        self.assertEqual(rc, 0)
        html = self.out.read_text(encoding="utf-8")
        self.assertTrue(html.startswith("<!doctype html>"))
        self.assertIn("<style>", html)
        self.assertIn("<script>", html)
        # No external resources / network / storage APIs in the source.
        self.assertNotIn("http://", html)
        self.assertNotIn("https://", html)
        self.assertNotIn("//", html.replace("</head>", ""))  # no protocol URLs
        for banned in ("innerHTML", "fetch(", "XMLHttpRequest",
                       "localStorage", "sessionStorage", "indexedDB",
                       "WebSocket", "EventSource", "navigator.sendBeacon",
                       "serviceWorker", "document.cookie"):
            self.assertNotIn(banned, html)
        self.assertIn('type="application/json"', html)

    def test_missing_argument_exits_nonzero(self):
        self.assertNotEqual(browse.main([]), 0)
        rc = browse.main([str(self.dir)])  # missing output path
        self.assertNotEqual(rc, 0)

    def test_missing_input_file_fails_without_output(self):
        (self.dir / "counts.tsv").unlink()
        with self.assertRaises(browse.BrowseError):
            browse.generate(self.dir, self.out)
        self.assertFalse(self.out.exists())
        rc = browse.main([str(self.dir), str(self.out)])
        self.assertEqual(rc, 1)
        self.assertFalse(self.out.exists())

    def test_bad_header_fails_without_output(self):
        write_tsv(self.dir / "terms.tsv",
                  ["term_id", "pos", "lemma", "frequency", "documents",
                   "forms", "status", "wrong_col"],
                  [("t1", "NOUN", "report", 1, 1, "report", "single", 0)])
        rc = browse.main([str(self.dir), str(self.out)])
        self.assertEqual(rc, 1)
        self.assertFalse(self.out.exists())

    def test_missing_input_directory(self):
        rc = browse.main([str(self.dir / "nope"), str(self.out)])
        self.assertEqual(rc, 1)


class JoinCorrectnessTests(CorpusMixin):
    def test_loader_joins_matches_and_counts(self):
        data = browse.load_data(self.dir)
        terms = {t[0]: t for t in data["terms"]}
        self.assertEqual(len(terms), 4)
        t1 = terms["t1"]
        self.assertEqual(t1[2], "report")           # lemma
        self.assertEqual(t1[3], 14)                 # frequency
        self.assertEqual(t1[4], 3)                  # documents
        self.assertEqual(t1[6], "ambiguous")        # status
        self.assertEqual(len(t1[9]), 2)             # matches joined
        self.assertEqual(t1[9][0][0], "skos:Concept")
        self.assertEqual(t1[9][1][1], "quarterly report")
        self.assertEqual(t1[10], [["d1", 8], ["d2", 4], ["d3", 2]])
        self.assertEqual(terms["t3"][9], [])        # unmatched: no matches
        self.assertEqual(terms["t3"][10], [["d1", 2]])
        # Search string is lowercased and covers lemma + curie + label.
        self.assertIn("skos:concept", t1[8])
        self.assertIn("quarterly report", t1[8])
        self.assertIn("meeting", terms["t2"][8])

    def test_embedded_payload_is_valid_escaped_json(self):
        html = browse.generate(self.dir, self.out)
        m = re.search(r'<script type="application/json" id="data">(.*?)'
                      r"</script>", html, re.S)
        self.assertIsNotNone(m)
        import json
        payload = json.loads(m.group(1))
        self.assertEqual(len(payload["terms"]), 4)
        self.assertEqual(len(payload["docs"]), 3)


class InjectionSafetyTests(CorpusMixin):
    MAL_TITLE = "<script>alert(1)</script>"
    MAL_LABEL = 'evil"x'
    MAL_FORM = "</script><img src=x onerror=alert(2)>"

    def test_malicious_strings_are_neutralized(self):
        write_tsv(self.dir / "documents.tsv", DOCS_HEADER, [
            ("d1", self.MAL_TITLE, "rev 1", 1, 10, 60),
        ])
        write_tsv(self.dir / "terms.tsv", TERMS_HEADER, [
            ("t1", "NOUN", self.MAL_FORM, 1, 1, self.MAL_FORM,
             "single", 1),
        ])
        write_tsv(self.dir / "matches.tsv", MATCHES_HEADER, [
            ("t1", "ex:C", self.MAL_LABEL, "exact", self.MAL_FORM),
        ])
        write_tsv(self.dir / "counts.tsv", COUNTS_HEADER,
                  [("t1", "d1", 1)])
        html = browse.generate(self.dir, self.out)
        # Raw payloads must never appear literally in the HTML...
        self.assertNotIn("<script>alert(1)</script>", html)
        self.assertNotIn('evil"x', html)  # quote is JSON-escaped
        self.assertNotIn("</script><img", html)
        self.assertIn('evil\\"x', html)
        # ...but escaped \u003c forms must be present.
        self.assertIn("\\u003cscript\\u003e", html)
        self.assertIn("\\u003c/script\\u003e", html)
        self.assertIn("\\u003cimg", html)
        # Only one real script block pair (data + app) remains.
        self.assertEqual(html.count("<script"), 2)
        self.assertEqual(html.count("</script>"), 2)

    def test_script_tag_breakout_attempt_in_title(self):
        write_tsv(self.dir / "documents.tsv", DOCS_HEADER, [
            ("d1", '</script><script>alert(1)</script>', "r", 1, 1, 1),
        ])
        html = browse.generate(self.dir, self.out)
        self.assertNotIn("</script><script>", html)
        self.assertEqual(html.count("<script"), 2)
        self.assertEqual(html.count("</script>"), 2)

    def test_u2028_line_separators_escaped(self):
        write_tsv(self.dir / "documents.tsv", DOCS_HEADER, [
            ("d1", "a\u2028b\u2029c", "r", 1, 1, 1),
        ])
        html = browse.generate(self.dir, self.out)
        self.assertNotIn("\u2028", html)
        self.assertNotIn("\u2029", html)
        self.assertIn("\\u2028", html)


class PerformanceSmokeTests(CorpusMixin):
    def test_large_corpus_generates_quickly(self):
        n = 5000
        doc_rows = [(f"d{i}", f"Doc {i}", f"rev {i % 5}", i, i * 10,
                     i * 60) for i in range(50)]
        write_tsv(self.dir / "documents.tsv", DOCS_HEADER, doc_rows)
        write_tsv(self.dir / "terms.tsv", TERMS_HEADER,
                  [(f"t{i}", "NOUN", f"term{i}", i, i % 50 + 1,
                    f"term{i}; terms", "single", 1) for i in range(n)])
        write_tsv(self.dir / "matches.tsv", MATCHES_HEADER,
                  [(f"t{i}", "ex:C", f"label {i}", "exact", f"term{i}")
                   for i in range(n)])
        write_tsv(self.dir / "counts.tsv", COUNTS_HEADER,
                  [(f"t{i}", f"d{i % 50}", i % 97 + 1) for i in range(n)])
        start = time.monotonic()
        rc = browse.main([str(self.dir), str(self.out)])
        elapsed = time.monotonic() - start
        self.assertEqual(rc, 0)
        self.assertTrue(self.out.stat().st_size > 1000)
        # Linear scan client-side; generation of 5k terms must be fast.
        # (30k terms scales linearly — same order of magnitude.)
        self.assertLess(elapsed, 10.0)


if __name__ == "__main__":
    unittest.main()
