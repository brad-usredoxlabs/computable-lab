# Offline vocabulary tools

Run these commands from this directory with Python 3. The tools use the standard library and work with local UTF-8, tab-separated files.

```sh
python3 verify.py /path/to/index
python3 browse.py /path/to/index /path/to/explorer.html
python3 -m unittest discover
```

The explorer embeds index data in its HTML file. Share it only with people who can read the original index.

| File | Columns in order |
| --- | --- |
| terms.tsv | term_id, pos, lemma, frequency, documents, forms, status, candidates |
| matches.tsv | term_id, curie, label, relation, matched_form |
| counts.tsv | term_id, document_id, frequency |
| documents.tsv | document_id, title, revision, pages, nonblank, characters |

Each file starts with a header. Term and document IDs are strings. The status field reports how many distinct CURIEs matched a term. A single match still needs review.
