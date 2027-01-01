#!/usr/bin/env python3
"""Validate the offline corpus word-index TSV files in a directory.

Usage: python3 verify.py <directory>

Checks the four TSVs (terms, matches, counts, documents) against the
schema in FORMAT.md: exact headers, primary keys, foreign keys, enum
values, positive-integer constraints, status/candidate consistency,
distinct counts, and per-term frequency/documents rollups.

Exit code 0 means all checks passed; 1 means at least one failure.
All failures are reported to stderr (one line each).
"""

import argparse
import csv
import os
import sys
from collections import defaultdict

FILES = ("terms.tsv", "matches.tsv", "counts.tsv", "documents.tsv")

HEADERS = {
    "terms.tsv": ["term_id", "pos", "lemma", "frequency", "documents",
                  "forms", "status", "candidates"],
    "matches.tsv": ["term_id", "curie", "label", "relation", "matched_form"],
    "counts.tsv": ["term_id", "document_id", "frequency"],
    "documents.tsv": ["document_id", "title", "revision", "pages",
                      "nonblank", "characters"],
}

POS_VALUES = {"NOUN", "PROPN", "VERB", "PHRASE"}
STATUS_VALUES = {"unmatched", "single", "ambiguous"}


def load_tsv(path, expected_header, errors):
    """Load a tab-separated file into a list of dicts.

    Records errors in `errors` for missing files, header mismatches,
    blank lines, and wrong column counts. Returns [] if the file could
    not be loaded.
    """
    if not os.path.isfile(path):
        errors.append("%s: file not found" % path)
        return []
    rows = []
    saw_header = False
    try:
        with open(path, "r", encoding="utf-8", newline="") as fh:
            reader = csv.reader(fh, delimiter="\t")
            for lineno, row in enumerate(reader, start=1):
                saw_header = True
                if lineno == 1:
                    if row != expected_header:
                        errors.append(
                            "%s: header mismatch, expected %r, got %r"
                            % (path, expected_header, row))
                        return []
                    continue
                if not row or all(c.strip() == "" for c in row):
                    errors.append("%s:%d: blank line" % (path, lineno))
                    continue
                if len(row) != len(expected_header):
                    errors.append(
                        "%s:%d: expected %d columns, got %d"
                        % (path, lineno, len(expected_header), len(row)))
                    continue
                rows.append(dict(zip(expected_header, row)))
    except (OSError, UnicodeDecodeError, csv.Error) as exc:
        errors.append("%s: cannot read file: %s" % (path, exc))
        return []
    if not saw_header:
        errors.append("%s: file is empty; header row is missing"
                      " (expected %r)" % (path, expected_header))
        return []
    return rows


def parse_int(value):
    """Return int(value) or None unless it is a plain optional-sign digits
    string (no surrounding whitespace or other decoration)."""
    if not isinstance(value, str):
        return None
    digits = value[1:] if value[:1] in ("+", "-") else value
    if digits and all(c in "0123456789" for c in digits):
        try:
            return int(value)
        except ValueError:
            return None
    return None


def validate_terms(rows, errors):
    term_ids = set()
    for i, row in enumerate(rows, start=2):
        where = "terms.tsv line %d" % i
        tid = row["term_id"]
        if not tid:
            errors.append("%s: empty term_id" % where)
        elif tid in term_ids:
            errors.append("%s: duplicate term_id %r" % (where, tid))
        else:
            term_ids.add(tid)
        pos = row["pos"]
        if pos not in POS_VALUES:
            errors.append("%s: invalid pos %r (expected one of %s)"
                          % (where, pos, ", ".join(sorted(POS_VALUES))))
        freq = parse_int(row["frequency"])
        if freq is None or freq <= 0:
            errors.append("%s: frequency must be a positive integer, "
                          "got %r" % (where, row["frequency"]))
        docs = parse_int(row["documents"])
        if docs is None or docs <= 0:
            errors.append("%s: documents must be a positive integer, "
                          "got %r" % (where, row["documents"]))
        elif freq is not None and docs > freq:
            errors.append("%s: documents (%d) exceeds frequency (%d)"
                          % (where, docs, freq))
        cands = parse_int(row["candidates"])
        if cands is None or cands < 0:
            errors.append("%s: candidates must be a non-negative integer, "
                          "got %r" % (where, row["candidates"]))
        status = row["status"]
        if status not in STATUS_VALUES:
            errors.append("%s: invalid status %r (expected one of %s)"
                          % (where, status,
                             ", ".join(sorted(STATUS_VALUES))))
        elif cands is not None and cands >= 0:
            expected = ("unmatched" if cands == 0 else
                        "single" if cands == 1 else "ambiguous")
            if status != expected:
                errors.append(
                    "%s: status %r inconsistent with candidates=%d "
                    "(expected %r)" % (where, status, cands, expected))
    return term_ids


def validate_documents(rows, errors):
    doc_ids = set()
    for i, row in enumerate(rows, start=2):
        where = "documents.tsv line %d" % i
        did = row["document_id"]
        if not did:
            errors.append("%s: empty document_id" % where)
        elif did in doc_ids:
            errors.append("%s: duplicate document_id %r" % (where, did))
        else:
            doc_ids.add(did)
        pages = parse_int(row["pages"])
        if pages is None or pages < 1:
            errors.append("%s: pages must be an integer >= 1, got %r"
                          % (where, row["pages"]))
        nonblank = parse_int(row["nonblank"])
        if nonblank is None or nonblank < 0:
            errors.append("%s: nonblank must be a non-negative integer, "
                          "got %r" % (where, row["nonblank"]))
        elif pages is not None and pages >= 1 and nonblank > pages:
            errors.append("%s: nonblank (%d) exceeds pages (%d)"
                          % (where, nonblank, pages))
        chars = parse_int(row["characters"])
        if chars is None or chars < 0:
            errors.append("%s: characters must be a non-negative integer, "
                          "got %r" % (where, row["characters"]))
    return doc_ids


def validate_counts(rows, term_ids, doc_ids, errors):
    pairs = set()
    per_term_freq = defaultdict(int)
    per_term_docs = defaultdict(set)
    for i, row in enumerate(rows, start=2):
        where = "counts.tsv line %d" % i
        tid = row["term_id"]
        did = row["document_id"]
        if tid not in term_ids:
            errors.append("%s: unknown term_id %r" % (where, tid))
        if did not in doc_ids:
            errors.append("%s: unknown document_id %r" % (where, did))
        pair = (tid, did)
        if pair in pairs:
            errors.append("%s: duplicate (term_id, document_id) pair %r"
                          % (where, pair))
        else:
            pairs.add(pair)
        freq = parse_int(row["frequency"])
        if freq is None or freq <= 0:
            errors.append("%s: frequency must be a positive integer, "
                          "got %r" % (where, row["frequency"]))
        else:
            per_term_freq[tid] += freq
            per_term_docs[tid].add(did)
    return per_term_freq, per_term_docs


def validate_matches(rows, term_ids, errors):
    pairs = set()
    curies_per_term = defaultdict(set)
    for i, row in enumerate(rows, start=2):
        where = "matches.tsv line %d" % i
        tid = row["term_id"]
        if tid not in term_ids:
            errors.append("%s: unknown term_id %r" % (where, tid))
        curie = row["curie"]
        if not curie:
            errors.append("%s: empty curie" % where)
        pair = (tid, curie)
        if pair in pairs:
            errors.append("%s: duplicate (term_id, curie) pair %r"
                          % (where, pair))
        else:
            pairs.add(pair)
            curies_per_term[tid].add(curie)
        if not row["matched_form"]:
            errors.append("%s: empty matched_form" % where)
    return curies_per_term


def cross_checks(term_rows, per_term_freq, per_term_docs, curies_per_term,
                 errors):
    for i, row in enumerate(term_rows, start=2):
        tid = row["term_id"]
        freq = parse_int(row["frequency"])
        docs = parse_int(row["documents"])
        cands = parse_int(row["candidates"])
        where = "terms.tsv line %d (%s)" % (i, tid or "?")
        got_freq = per_term_freq.get(tid, 0)
        if freq is not None and got_freq != freq:
            errors.append("%s: frequency rollup mismatch: sum of counts is "
                          "%d, expected %d" % (where, got_freq, freq))
        got_docs = len(per_term_docs.get(tid, ()))
        if docs is not None and got_docs != docs:
            errors.append("%s: documents rollup mismatch: counts reference "
                          "%d documents, expected %d"
                          % (where, got_docs, docs))
        got_curies = len(curies_per_term.get(tid, ()))
        if cands is not None and got_curies != cands:
            errors.append("%s: candidates mismatch: %d distinct curie(s) in "
                          "matches.tsv, expected %d"
                          % (where, got_curies, cands))


def verify_directory(directory):
    """Validate the four TSVs in `directory`. Returns a list of errors."""
    errors = []
    term_rows = load_tsv(os.path.join(directory, "terms.tsv"),
                         HEADERS["terms.tsv"], errors)
    match_rows = load_tsv(os.path.join(directory, "matches.tsv"),
                          HEADERS["matches.tsv"], errors)
    count_rows = load_tsv(os.path.join(directory, "counts.tsv"),
                          HEADERS["counts.tsv"], errors)
    doc_rows = load_tsv(os.path.join(directory, "documents.tsv"),
                        HEADERS["documents.tsv"], errors)
    term_ids = validate_terms(term_rows, errors)
    doc_ids = validate_documents(doc_rows, errors)
    per_term_freq, per_term_docs = validate_counts(
        count_rows, term_ids, doc_ids, errors)
    curies_per_term = validate_matches(match_rows, term_ids, errors)
    cross_checks(term_rows, per_term_freq, per_term_docs, curies_per_term,
                 errors)
    return errors


def main(argv=None):
    parser = argparse.ArgumentParser(
        description="Validate the offline corpus word-index TSV files.")
    parser.add_argument("directory", help="directory containing the TSVs")
    args = parser.parse_args(argv)
    if not os.path.isdir(args.directory):
        print("error: %s is not a directory" % args.directory,
              file=sys.stderr)
        return 1
    errors = verify_directory(args.directory)
    if errors:
        for err in errors:
            print("error: %s" % err, file=sys.stderr)
        print("%d error(s) found" % len(errors), file=sys.stderr)
        return 1
    print("OK: all TSV checks passed in %s" % args.directory)
    return 0


if __name__ == "__main__":
    sys.exit(main())
