# Vendor products are ingested from evidence before acceptance

Choosing a vendor search result stages source acquisition rather than creating a
material named after a search title. Fetch the product page, discover and download
its linked product PDF when available, preserve source bytes and checksums, and
use the shared PDF/text extraction and inference infrastructure. An unavailable
PDF is reported honestly; the reviewer can supply a PDF URL or upload the file.
Readable HTML is a labeled fallback, never described as a downloaded PDF.

Save as much supported material data as the extraction recovered. A material
concept is independent of vendor, catalog number, commercial product name,
package size and inventory. The clean material identity is required; missing
optional chemistry or commercial details do not block its acceptance. When
vendor and catalog number are available, also create the linked vendor product;
its display name may reuse the concept name when no commercial name was found.
Otherwise save the concept alone, preserving all scraped commercial details and
source evidence in the accepted extraction for later enrichment. Unknown fields
stay absent. Existing concept values are retained; newly recovered facts may fill
missing concept fields without replacing curated values.

Vendor selection starts acquisition and extraction immediately. A declarative
vendor-document registry defines vendor hosts, catalog identifiers, document
roles, discovery links/APIs/templates, actual file formats, country/language,
public access requirements and lot-dependent certificates. The generic discovery
engine follows the registry and uses the configured Exa web search as a fallback
for missing product documents. Search results must match the selected product's
catalog identity and declared official document hosts; general catalogs and a
different product's documents are not silently ingested. Download the original
bytes, not a search engine's summary masquerading as a document. Credentials and
temporary signed download query strings do not belong in registry files.

Preserve the selected search title and description as a separate, labeled source
through initial intake, retry, re-extraction and restoration, for every vendor
and ingredient role. Explicit catalog details in this source may fill missing
document headers; chemical properties require the product documents. Retained
reviewed values keep their meaning and never acquire a new document's evidence.
New sources fill blanks without replacing an already chosen catalog identity.

Available package sizes do not force a bottle selection. Several supported sizes
of one catalog product remain editable package options and are saved alongside
their evidence in product provenance; package_size remains the single explicitly
chosen size when there is one. Products and variants link to their shared material
concept and its ontology identity. Different grades or catalog identities remain
distinct products even when they share that concept. A category listing with no
catalog identity does not become an invented purchasable product.

During a material clarification journey, selecting the vendor product explicitly
authorizes its intake. If the evidence-grounded compiler returns a complete,
unambiguous result, accept that exact draft through the ordinary acceptance API
and return to the original dialogue without another start/save decision. Missing
or conflicting required facts remain on the editable review surface. This
selection authorization does not authorize a physical material addition or an
experimental event. Outside the journey, selection still starts extraction,
with an explicit save for the resulting review. Manual source controls are a
collapsed fallback, never the first task imposed on the biologist. StrictMode,
rerenders and retries must not duplicate acquisition or acceptance; leaving the
surface invalidates its pending return action.

Product sheets, specifications and SDS describe the catalog product. A CoA
describes an actual manufactured lot: its attachment target is the material
instance with the corresponding vendor product and lot number. Product identity
intake must not request a lot number, select an arbitrary lot certificate, or
attach CoA measurements to the reusable catalog product or material concept.

A supplier page can describe several catalogue items or kit components. Its URL
does not collapse those products into one record. The native owner uses the
reviewed catalogue identity declared by the ingestion policy, preserves existing
record IDs, and keeps separate items separate across saves and retries. Every
item can cite the same stored source without overwriting its sibling's data.

Every acquired source preserves its original PDF bytes or HTML capture on the
configured lab storage provider (S3 when configured), with a content hash and
data-reference. The product's document links point to those stored originals.
HTML transcription excludes executable scripts, styles and comments while
retaining structured JSON product metadata and visible tables. Page machinery
must not consume the extraction budget before the product facts are reached.
Structured field evidence records the destination field, extracted and recorded
values/units, source document and data-reference, checksum, page and exact quote.
An edited value is explicitly distinguished from a source-supported value;
manual values cannot acquire fabricated document support. Unit conversions use
the declared conversion policy. This is record-field provenance, not a fabricated
experimental result or a claim about biological effects. Instance evidence has
the same source contract, with lot-specific CoAs supporting that instance's fields.

The SDS is a first-class source role. Discover and download it when linked, or
let the biologist attach its URL/file. Preserve the original bytes in the lab's
configured storage bucket/device through the existing ArtifactBlobStore and
data-reference linking mechanism, including checksums. The vendor record links
to the stored original. Specifications and COAs may be HTML pages (including
Sigma sources); Abcam product datasheets may be PDFs. Keep the actual media type,
document role and external source URL, and provide authenticated stored-document
links on the finished record page. Downloaded HTML is served as an attachment,
never executed as trusted application markup. No storage device means a visible
failure, not a silent fallback to committing binary files into git.

The focused material acquisition page retains the conversation and checkpoint.
It displays sources, extracted text, evidence quotations, proposed values and
their suggested destination fields. The biologist can edit values, change or
exclude mappings, and attach ontology references by role. Species searches NCBI
Taxonomy, tissue origin searches UBERON, cell type searches CL, chemical identity
searches CHEBI/NCIT, and labware searches the lab's LWO registry configured from
the lab-ontologies repository. LWO classifications do not supply physical labware
geometry. Ontology suggestions must come from actual lookup results; the model
does not invent CURIEs. Role vocabulary and mapping contracts live in YAML.

Extraction yields a validated, actor-owned extraction draft with exact source
references and evidence spans. The model proposes facts, not arbitrary record
paths. The deterministic draft compiler validates and projects the reviewed
material and vendor product using the shared FormDraftService, staged store,
CompilerKernel, review hash and accept lifecycle. Direct edits recompile without
inference; acceptance performs no new AI calls. Downloading, extracting and
previewing create no canonical material/product records. Source
artifacts and review history may be persisted. Changing the source invalidates
the previous preview, and a stale response cannot replace the current choice.

Map canonical names, CAS number, molecular formula, molecular weight (g/mol) and
solubility to concept chemistry; vendor, catalog number, product URL, package size,
grade and storage to purchased product identity. Vendor-reported chemistry and
evidence remain inspectable on the product. Preserve role-specific ontology links
and source-document references. Do not replace an existing concept's scientific
fields silently or create duplicate vendor products on retries. Only explicit
acceptance or the journey's explicit product-selection authorization commits
the compiled records; completing intake returns their identities
to the original dialogue through the existing material journey.

When several extracted facts target one field, show an explicit single-choice
review above the individual mappings, using the policy's field label. Each
candidate shows its value, source and page/quotation. No candidate is selected
while multiple values are still mapped. Choosing one maps that fact and excludes
the competing mappings; switching the choice preserves unrelated edits and all
source evidence. The reviewer can also exclude the entire group. Native edits
invalidate the compiled preview and recompile without another extraction; only
the accepted selection supplies the record's value and supporting field evidence.
This applies to every field, including grade/purity, rather than a vendor-specific
or chemical-specific exception.

Ontology links are a collection of role/reference pairs, not a single value.
At most one link is the primary identity (role `identity`: "I am this").
Organism and tissue links describe origin ("from this organism/tissue") and do
not become identity classes. Primary identity can be selected or replaced while
the origin links remain intact. The vocabulary and relationship semantics live
in YAML; the collection schema enforces the primary-link cardinality.
Selected labels and CURIEs remain visible in persistent rows; adding an organism,
tissue, cell-type or another classification never replaces another role's link.
Each row can be removed independently. Existing links populate re-ingestion,
and unsaved additions survive recompilation or attaching another source.
Search results are styled, keyboard-operable choices with a label, CURIE and
ontology source. Field text, selected references and result text use paired
foreground/background theme tokens and remain readable in light and dark modes.

Verify real PDF download/extraction, quotation grounding and units, review edits,
ontology scope, no canonical writes before acceptance, actor ownership, stale
source/refusal and retry behavior, and mobile confirmation/chat retention. Deploy
and check the actual 5193 flow with disposable records rather than editing the
scientist's current experiment.
