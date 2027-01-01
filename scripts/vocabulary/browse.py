#!/usr/bin/env python3
"""browse.py — build a self-contained offline HTML vocabulary explorer.

Usage: python3 browse.py <input_dir> <output.html>

Reads a corpus word index (see FORMAT.md) consisting of terms.tsv,
matches.tsv, counts.tsv and documents.tsv (UTF-8, tab separated, with
header row, minimal quoting). Writes a single HTML file with all data
embedded that can be opened offline in any modern browser. All input is
treated as untrusted: it is JSON-serialized with angle brackets and
ampersands escaped, and the client renders every string via
textContent only (never innerHTML). No external resources, storage or
networking are used.
"""

import csv
import json
import sys
from collections import defaultdict

FILES = {
    "terms.tsv": ["term_id", "pos", "lemma", "frequency", "documents",
                  "forms", "status", "candidates"],
    "matches.tsv": ["term_id", "curie", "label", "relation", "matched_form"],
    "counts.tsv": ["term_id", "document_id", "frequency"],
    "documents.tsv": ["document_id", "title", "revision", "pages",
                      "nonblank", "characters"],
}


class BrowseError(Exception):
    """Fatal, user-facing error (bad input, bad arguments, ...)."""


def _read_tsv(path, expected_header):
    with open(path, "r", encoding="utf-8", newline="") as fh:
        reader = csv.reader(fh, delimiter="\t", quoting=csv.QUOTE_MINIMAL)
        rows = [row for row in reader]
    if not rows:
        raise BrowseError(f"{path.name}: empty file, expected header "
                          f"{expected_header}")
    if rows[0] != expected_header:
        raise BrowseError(f"{path.name}: bad header {rows[0]!r}, "
                          f"expected {expected_header}")
    return rows[1:]


def _as_int(value, where):
    try:
        return int(value)
    except (TypeError, ValueError):
        raise BrowseError(f"{where}: expected integer, got {value!r}")


def load_data(input_dir):
    """Read and pre-join the four TSVs into a compact JSON-ready dict.

    Terms are arrays, not dicts, to keep the embedded payload small:
      [term_id, pos, lemma, frequency, documents, forms, status,
       candidates, search, matches, counts]
    where matches = [[curie, label, relation, matched_form], ...] and
    counts = [[document_id, frequency], ...] (per document, newest order
    preserved from counts.tsv).
    """
    from pathlib import Path
    d = Path(input_dir)
    if not d.is_dir():
        raise BrowseError(f"input directory not found: {d}")
    for name, header in FILES.items():
        if not (d / name).is_file():
            raise BrowseError(f"missing input file: {d / name}")

    doc_rows = _read_tsv(d / "documents.tsv", FILES["documents.tsv"])
    docs = [[r[0], r[1], r[2]] for r in doc_rows]  # id, title, revision
    doc_titles = {r[0]: r[1] for r in doc_rows}

    matches_by_term = defaultdict(list)
    for r in _read_tsv(d / "matches.tsv", FILES["matches.tsv"]):
        matches_by_term[r[0]].append([r[1], r[2], r[3], r[4]])

    counts_by_term = defaultdict(list)
    for r in _read_tsv(d / "counts.tsv", FILES["counts.tsv"]):
        counts_by_term[r[0]].append([r[1], _as_int(r[2], "counts.tsv")])

    terms = []
    for r in _read_tsv(d / "terms.tsv", FILES["terms.tsv"]):
        term_id, pos, lemma = r[0], r[1], r[2]
        frequency = _as_int(r[3], f"terms.tsv {term_id} frequency")
        documents = _as_int(r[4], f"terms.tsv {term_id} documents")
        forms, status = r[5], r[6]
        candidates = _as_int(r[7], f"terms.tsv {term_id} candidates")
        matches = matches_by_term.get(term_id, [])
        counts = counts_by_term.get(term_id, [])
        # Lowercased concatenation powering substring search over
        # lemma, forms, CURIEs, labels, relations and the term id itself.
        search = " ".join([term_id, lemma, forms, pos] +
                          [m[0] + " " + m[1] + " " + m[2] + " " + m[3]
                           for m in matches])
        search = search.lower()
        terms.append([term_id, pos, lemma, frequency, documents, forms,
                      status, candidates, search, matches, counts])

    return {"docs": docs, "terms": terms, "doc_titles": doc_titles}


def _embed_json(payload):
    """json.dumps + escape everything that could break out of a <script>."""
    text = json.dumps(payload, ensure_ascii=False, separators=(",", ":"))
    return (text.replace("<", "\\u003c").replace(">", "\\u003e")
                .replace("&", "\\u0026")
                .replace("\u2028", "\\u2028")
                .replace("\u2029", "\\u2029"))


def build_html(data):
    payload = _embed_json({"docs": data["docs"], "terms": data["terms"]})
    return HTML_TEMPLATE.replace("__DATA__", payload)


HTML_TEMPLATE = r"""<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>Vocabulary Explorer</title>
<style>
:root{--bg:#f6f7f9;--card:#fff;--ink:#1c2733;--mut:#5b6b7b;--line:#dde3ea;
--acc:#2456c8;--acc-ink:#fff;--bad:#b3261e;--ok:#1c7a3d;--warn:#8a5a00}
*{box-sizing:border-box}
body{margin:0;font:15px/1.45 system-ui,-apple-system,"Segoe UI",Roboto,
sans-serif;background:var(--bg);color:var(--ink)}
header{background:var(--acc);color:var(--acc-ink);padding:14px 20px}
header h1{margin:0;font-size:19px;font-weight:650}
header p{margin:2px 0 0;font-size:13px;opacity:.85}
main{display:grid;grid-template-columns:1fr 380px;gap:16px;
padding:16px 20px;max-width:1400px;margin:0 auto}
@media(max-width:900px){main{grid-template-columns:1fr}}
.panel{background:var(--card);border:1px solid var(--line);border-radius:10px;
padding:14px}
.controls{display:flex;flex-wrap:wrap;gap:10px;align-items:end;margin-bottom:10px}
.controls label{display:flex;flex-direction:column;gap:3px;font-size:12px;
color:var(--mut)}
input,select,button{font:inherit;border:1px solid var(--line);border-radius:7px;
padding:6px 9px;background:#fff;color:var(--ink)}
input:focus,select:focus,button:focus,[tabindex]:focus{outline:2px solid var(--acc);
outline-offset:1px}
#q{min-width:220px}
.sortbtn[aria-pressed="true"]{background:var(--acc);color:var(--acc-ink);
border-color:var(--acc)}
table{width:100%;border-collapse:collapse;font-size:14px}
th{text-align:left;font-size:12px;color:var(--mut);border-bottom:2px solid var(--line);
padding:6px 8px;white-space:nowrap}
td{padding:6px 8px;border-bottom:1px solid var(--line);vertical-align:top}
tbody tr{cursor:pointer}
tbody tr:hover{background:#eef2f8}
.num{text-align:right;font-variant-numeric:tabular-nums}
.badge{display:inline-block;font-size:11px;padding:1px 7px;border-radius:99px;
border:1px solid var(--line);background:#f0f3f7;white-space:nowrap}
.b-single{color:var(--ok);border-color:#bfe3cd;background:#eaf7ef}
.b-ambiguous{color:var(--warn);border-color:#ecd9a8;background:#fbf3df}
.b-unmatched{color:var(--mut)}
.pager{display:flex;gap:10px;align-items:center;margin-top:10px;font-size:13px}
.pager button{cursor:pointer}
.pager button[disabled]{opacity:.45;cursor:default}
#detail{position:relative}
#detail h2{margin:0 0 8px;font-size:16px;word-break:break-word}
#detail h3{margin:14px 0 6px;font-size:13px;color:var(--mut);
text-transform:uppercase;letter-spacing:.04em}
.kv{font-size:13px;color:var(--mut);margin:0 0 8px;word-break:break-word}
.cand{border:1px solid var(--line);border-radius:8px;padding:8px 10px;
margin:0 0 8px;font-size:13px;overflow-wrap:anywhere}
.cand b{font-size:14px}
.cand .curie{color:var(--acc);font-family:ui-monospace,Consolas,monospace;
font-size:12px}
.cand .rel{color:var(--mut)}
.clist{display:grid;gap:2px}
.clist .row{display:flex;justify-content:space-between;gap:8px;font-size:13px;
padding:2px 0}
.clist .row .t{overflow-wrap:anywhere}
#closeDetail{position:absolute;top:10px;right:10px;cursor:pointer;
padding:2px 9px}
.empty{color:var(--mut);font-size:14px;padding:18px 4px}
[hidden]{display:none!important}
.sr{position:absolute;width:1px;height:1px;margin:-1px;padding:0;
overflow:hidden;clip:rect(0 0 0 0);border:0}
</style>
</head>
<body>
<header><h1>Vocabulary Explorer</h1>
<p>Offline corpus word index &mdash; search, filter and inspect terms</p></header>
<main>
<section class="panel" aria-label="Term results">
<div class="controls">
<label>Search<input id="q" type="search" placeholder="lemma, form, CURIE, ID&hellip;"
 autocomplete="off"></label>
<label>POS<select id="pos"><option value="">All</option><option>NOUN</option>
<option>PROPN</option><option>VERB</option><option>PHRASE</option></select></label>
<label>Status<select id="status"><option value="">All</option>
<option>unmatched</option><option>single</option><option>ambiguous</option>
</select></label>
<label>Document<select id="doc"><option value="">All</option></select></label>
<button id="sortFreq" class="sortbtn" aria-pressed="true"
 title="Sort by total frequency">Frequency &darr;</button>
<button id="sortBreadth" class="sortbtn" aria-pressed="false"
 title="Sort by number of documents">Documents &darr;</button>
</div>
<p id="live" class="sr" aria-live="polite"></p>
<table>
<thead><tr><th scope="col">Lemma</th><th scope="col">Forms</th>
<th scope="col">POS</th><th scope="col">Status</th>
<th scope="col" class="num">Freq</th><th scope="col" class="num">Docs</th>
<th scope="col" class="num">Cand.</th></tr></thead>
<tbody id="rows"></tbody>
</table>
<p id="nores" class="empty" hidden>No terms match.</p>
<div class="pager">
<button id="prev" type="button">&larr; Prev</button>
<span id="pageInfo"></span>
<button id="next" type="button">Next &rarr;</button>
</div>
</section>
<aside class="panel" id="detail" hidden aria-label="Term details">
<button id="closeDetail" type="button" aria-label="Close details">&times;</button>
<h2 id="dTitle"></h2>
<p class="kv" id="dMeta"></p>
<h3>Counts per document</h3>
<div class="clist" id="dCounts"></div>
<h3>Candidate labels</h3>
<div id="dCands"></div>
</aside>
</main>
<script type="application/json" id="data">__DATA__</script>
<script>
"use strict";
var D=JSON.parse(document.getElementById("data").textContent);
var DOC=new Map();
D.docs.forEach(function(d){DOC.set(d[0],d);});
var TERM=D.terms, PAGE_SIZE=50;
var state={q:"",pos:"",status:"",doc:"",sort:"freq",page:0};
var lastFocus=null;
function $(id){return document.getElementById(id);}
function el(tag,cls,text){var n=document.createElement(tag);
if(cls)n.className=cls;
if(text instanceof Node){n.appendChild(text);}
else if(text!==undefined&&text!==null){n.textContent=text;}
return n;}
function statusBadge(s){var b=el("span","badge b-"+(s||"unmatched"),s||"");
return b;}
function filtered(){
var q=state.q,pos=state.pos,sts=state.status,doc=state.doc;
var out=[];
for(var i=0;i<TERM.length;i++){var t=TERM[i];
if(pos&&t[1]!==pos)continue;
if(sts&&t[6]!==sts)continue;
if(doc){var hit=false;var c=t[10];
for(var j=0;j<c.length;j++){if(c[j][0]===doc){hit=true;break;}}
if(!hit)continue;}
if(q&&t[8].indexOf(q)===-1)continue;
out.push(t);}
var key=state.sort==="freq"?3:4;
out.sort(function(a,b){return b[key]-a[key];});
return out;}
function render(){
var list=filtered();
var pages=Math.max(1,Math.ceil(list.length/PAGE_SIZE));
if(state.page>=pages)state.page=pages-1;
if(state.page<0)state.page=0;
var start=state.page*PAGE_SIZE;
var slice=list.slice(start,start+PAGE_SIZE);
var tb=$("rows");
while(tb.firstChild)tb.removeChild(tb.firstChild);
for(var i=0;i<slice.length;i++){
var t=slice[i];
var tr=el("tr"); tr.tabIndex=0;
tr.appendChild(el("td","lemma",t[2]));
var forms=el("td"); forms.appendChild(el("span",null,t[5]));
tr.appendChild(forms);
tr.appendChild(el("td",null,el("span","badge",t[1])));
tr.appendChild(el("td",null,statusBadge(t[6])));
tr.appendChild(el("td","num",String(t[3])));
tr.appendChild(el("td","num",String(t[4])));
tr.appendChild(el("td","num",String(t[7])));
(function(term,tr){
tr.addEventListener("click",function(){openDetail(term,tr);});
tr.addEventListener("keydown",function(e){
if(e.key==="Enter"||e.key===" "){e.preventDefault();openDetail(term,tr);}});
})(t,tr);
tb.appendChild(tr);}
$("nores").hidden=list.length>0;
$("pageInfo").textContent="Page "+(state.page+1)+" of "+pages+
" ("+list.length+" term"+(list.length===1?"":"s")+")";
$("prev").disabled=state.page<=0;
$("next").disabled=state.page>=pages-1;
$("live").textContent=list.length+" terms match";
}
function openDetail(t,row){
lastFocus=row;
$("dTitle").textContent=t[2];
$("dMeta").textContent="ID "+t[0]+" · "+t[1]+" · status: "+t[6]+
" · frequency: "+t[3]+" · in "+t[4]+" document"+(t[4]===1?"":"s");
var dc=$("dCounts");
while(dc.firstChild)dc.removeChild(dc.firstChild);
if(!t[10].length)dc.appendChild(el("p","empty","No document counts."));
for(var i=0;i<t[10].length;i++){
var row2=el("div","row"),cid=t[10][i][0],doc=DOC.get(cid);
var title=doc?doc[1]:cid, rev=doc?(" · rev "+doc[2]):"";
row2.appendChild(el("span","t",title));
row2.appendChild(el("span",null,String(t[10][i][1])));
row2.title=cid+rev;
dc.appendChild(row2);}
var dcd=$("dCands");
while(dcd.firstChild)dcd.removeChild(dcd.firstChild);
if(!t[9].length)dcd.appendChild(el("p","empty","No candidate labels."));
for(var k=0;k<t[9].length;k++){
var m=t[9][k],card=el("div","cand");
card.appendChild(el("b",null,m[1]));
var cur=el("div","curie",m[0]); card.appendChild(cur);
card.appendChild(el("div","rel",(m[2]?("relation: "+m[2]):"")+
(m[3]?(" · matched form: "+m[3]):"")));
dcd.appendChild(card);}
$("detail").hidden=false;
$("closeDetail").focus();}
function closeDetail(){
$("detail").hidden=true;
if(lastFocus){lastFocus.focus();lastFocus=null;}}
$("closeDetail").addEventListener("click",closeDetail);
document.addEventListener("keydown",function(e){
if(e.key==="Escape"&&!$("detail").hidden)closeDetail();});
var timer=null;
$("q").addEventListener("input",function(){
clearTimeout(timer);
timer=setTimeout(function(){state.q=$("q").value.trim().toLowerCase();
state.page=0;render();},120);});
$("pos").addEventListener("change",function(){
state.pos=this.value;state.page=0;render();});
$("status").addEventListener("change",function(){
state.status=this.value;state.page=0;render();});
(function(){
var sel=$("doc");
D.docs.forEach(function(d){
var o=document.createElement("option");o.value=d[0];
o.textContent=(d[1].length>60?d[1].slice(0,60)+"…":d[1])+" ["+d[0]+"]";
sel.appendChild(o);});
sel.addEventListener("change",function(){
state.doc=this.value;state.page=0;render();});})();
function setSort(mode){
state.sort=mode;state.page=0;
$("sortFreq").setAttribute("aria-pressed",String(mode==="freq"));
$("sortBreadth").setAttribute("aria-pressed",String(mode==="breadth"));
render();}
$("sortFreq").addEventListener("click",function(){setSort("freq");});
$("sortBreadth").addEventListener("click",function(){setSort("breadth");});
$("prev").addEventListener("click",function(){state.page--;render();});
$("next").addEventListener("click",function(){state.page++;render();});
render();
</script>
</body>
</html>
"""


def generate(input_dir, output_path):
    data = load_data(input_dir)
    html = build_html(data)
    with open(output_path, "w", encoding="utf-8") as fh:
        fh.write(html)
    return html


def main(argv=None):
    argv = list(sys.argv[1:] if argv is None else argv)
    if len(argv) != 2:
        print("usage: python3 browse.py <input_dir> <output.html>",
              file=sys.stderr)
        return 2
    input_dir, output_path = argv
    try:
        generate(input_dir, output_path)
    except BrowseError as exc:
        print(f"browse: error: {exc}", file=sys.stderr)
        return 1
    except OSError as exc:
        print(f"browse: error: {exc}", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
