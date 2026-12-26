"""Tests for verify.py using synthetic office data."""

import csv
import os
import tempfile
import unittest

import verify


HEADERS = verify.HEADERS


def write_tsv(path, header, rows):
    with open(path, "w", encoding="utf-8", newline="") as fh:
        writer = csv.writer(fh, delimiter="\t", lineterminator="\n")
        writer.writerow(header)
        writer.writerows(rows)


class VerifyTest(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.dir = self.tmp.name

        # terms: term_id, pos, lemma, frequency, documents, forms,
        #        status, candidates
        self.terms = [
            ["invoice", "NOUN", "invoice", "5", "2",
             "invoices; invoiced", "ambiguous", "2"],
            ["meeting notes", "PHRASE", "meeting notes", "3", "1",
             "meeting notes", "single", "1"],
            ["review", "VERB", "review", "2", "2",
             "reviewed; reviewing", "unmatched", "0"],
            ["Acme", "PROPN", "Acme", "1", "1",
             "Acme Corp", "single", "1"],
        ]
        # matches: term_id, curie, label, relation, matched_form
        self.matches = [
            ["invoice", "oeg:2773", "Invoice", "seeAlso", "invoices"],
            ["invoice", "skos:note", "Billing note", "related", "invoiced"],
            ["meeting notes", "oag:Minutes", "Minutes", "exact",
             "meeting notes"],
            ["Acme", "viaf:12345", "Acme Corp", "exact", "Acme"],
        ]
        # counts: term_id, document_id, frequency
        self.counts = [
            ["invoice", "doc1", "3"],
            ["invoice", "doc2", "2"],
            ["meeting notes", "doc1", "3"],
            ["Acme", "doc2", "1"],
            ["review", "doc1", "1"],
            ["review", "doc2", "1"],
        ]
        # documents: document_id, title, revision, pages, nonblank,
        #            characters
        self.documents = [
            ["doc1", "Q3 Report", "r1", "10", "9", "25000"],
            ["doc2", "Vendor Handbook", "r2", "4", "4", "9000"],
        ]
        self.write_all()

    def tearDown(self):
        self.tmp.cleanup()

    def write_all(self, terms=None, matches=None, counts=None,
                  documents=None):
        write_tsv(os.path.join(self.dir, "terms.tsv"),
                  HEADERS["terms.tsv"],
                  self.terms if terms is None else terms)
        write_tsv(os.path.join(self.dir, "matches.tsv"),
                  HEADERS["matches.tsv"],
                  self.matches if matches is None else matches)
        write_tsv(os.path.join(self.dir, "counts.tsv"),
                  HEADERS["counts.tsv"],
                  self.counts if counts is None else counts)
        write_tsv(os.path.join(self.dir, "documents.tsv"),
                  HEADERS["documents.tsv"],
                  self.documents if documents is None else documents)

    # --- helpers ---------------------------------------------------------

    def assert_valid(self):
        self.assertEqual(verify.main([self.dir]), 0)

    def assert_invalid(self):
        self.assertNotEqual(verify.main([self.dir]), 0)

    # --- valid data ------------------------------------------------------

    def test_valid_directory(self):
        self.assert_valid()

    # --- missing files / headers ------------------------------------------

    def test_missing_file(self):
        os.remove(os.path.join(self.dir, "counts.tsv"))
        self.assert_invalid()

    def test_missing_directory(self):
        self.assertNotEqual(
            verify.main([os.path.join(self.dir, "nope")]), 0)

    def test_all_files_empty(self):
        for name in ("terms.tsv", "matches.tsv", "counts.tsv",
                     "documents.tsv"):
            open(os.path.join(self.dir, name), "w").close()
        self.assert_invalid()

    def test_single_empty_file(self):
        open(os.path.join(self.dir, "terms.tsv"), "w").close()
        self.assert_invalid()

    def test_whitespace_padded_integer_rejected(self):
        bad = list(self.terms[0])
        bad[3] = " 5 "
        self.write_all(terms=[bad])
        self.assert_invalid()

    def test_wrong_header(self):
        write_tsv(os.path.join(self.dir, "terms.tsv"),
                  ["term_id", "pos", "lemma"], [])
        self.assert_invalid()

    def test_short_row(self):
        self.write_all(terms=[self.terms[0][:-1]])
        self.assert_invalid()

    # --- terms checks ------------------------------------------------------

    def test_duplicate_term_id(self):
        dup = list(self.terms[0])
        self.write_all(terms=[self.terms[0], dup])
        self.assert_invalid()

    def test_bad_pos(self):
        bad = list(self.terms[0])
        bad[1] = "ADJ"
        self.write_all(terms=[bad])
        self.assert_invalid()

    def test_non_integer_frequency(self):
        bad = list(self.terms[0])
        bad[3] = "five"
        self.write_all(terms=[bad])
        self.assert_invalid()

    def test_zero_frequency(self):
        bad = list(self.terms[0])
        bad[3] = "0"
        bad[4] = "0"
        self.write_all(terms=[bad])
        self.assert_invalid()

    def test_negative_candidates(self):
        bad = list(self.terms[0])
        bad[7] = "-1"
        self.write_all(terms=[bad])
        self.assert_invalid()

    def test_status_candidates_mismatch(self):
        bad = list(self.terms[0])
        bad[6] = "unmatched"  # candidates == 2 requires "ambiguous"
        self.write_all(terms=[bad])
        self.assert_invalid()

    # --- documents checks --------------------------------------------------

    def test_duplicate_document_id(self):
        self.write_all(documents=[self.documents[0], self.documents[0]])
        self.assert_invalid()

    def test_nonblank_exceeds_pages(self):
        bad = list(self.documents[0])
        bad[4] = "99"
        self.write_all(documents=[bad])
        self.assert_invalid()

    def test_zero_pages(self):
        bad = list(self.documents[0])
        bad[3] = "0"
        bad[4] = "0"
        self.write_all(documents=[bad])
        self.assert_invalid()

    # --- counts checks -----------------------------------------------------

    def test_duplicate_counts_pair(self):
        self.write_all(counts=[self.counts[0], list(self.counts[0])])
        self.assert_invalid()

    def test_counts_unknown_term_fk(self):
        bad = list(self.counts[0])
        bad[0] = "nonexistent"
        self.write_all(counts=[bad])
        self.assert_invalid()

    def test_counts_unknown_document_fk(self):
        bad = list(self.counts[0])
        bad[1] = "doc9"
        self.write_all(counts=[bad])
        self.assert_invalid()

    def test_counts_zero_frequency(self):
        bad = list(self.counts[0])
        bad[2] = "0"
        self.write_all(counts=[bad])
        self.assert_invalid()

    # --- matches checks ----------------------------------------------------

    def test_duplicate_match_pair(self):
        self.write_all(matches=[self.matches[0], list(self.matches[0])])
        self.assert_invalid()

    def test_matches_unknown_term_fk(self):
        bad = list(self.matches[0])
        bad[0] = "nonexistent"
        self.write_all(matches=[bad])
        self.assert_invalid()

    # --- cross rollups ------------------------------------------------------

    def test_frequency_rollup_mismatch(self):
        bad = list(self.counts[0])
        bad[2] = "99"
        self.write_all(counts=[bad] + self.counts[1:])
        self.assert_invalid()

    def test_documents_rollup_mismatch(self):
        # invoice claims documents=2 but counts only reference doc1
        self.write_all(counts=[self.counts[2], self.counts[3]])
        self.assert_invalid()

    def test_candidates_vs_distinct_curies_mismatch(self):
        # invoice has status ambiguous / candidates 2 but only one match
        self.write_all(matches=[self.matches[0]] + self.matches[2:])
        self.assert_invalid()


if __name__ == "__main__":
    unittest.main()
