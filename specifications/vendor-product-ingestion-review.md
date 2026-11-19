# Vendor products are ingested from evidence before acceptance

Choosing a vendor search result stages source acquisition rather than creating a
material named after a search title. Fetch the product page, discover and download
its linked product PDF when available, preserve source bytes and checksums, and
use the shared PDF/text extraction and inference infrastructure. An unavailable
PDF is reported honestly; the reviewer can supply a PDF URL or upload the file.
Readable HTML is a labeled fallback, never described as a downloaded PDF.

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
inference; acceptance performs no new AI calls. Reading, selecting, downloading,
extracting and previewing create no canonical material/product records. Source
artifacts and review history may be persisted. Changing the source invalidates
the previous preview, and a stale response cannot replace the current choice.

Map canonical names, CAS number, molecular formula, molecular weight (g/mol) and
solubility to concept chemistry; vendor, catalog number, product URL, package size,
grade and storage to purchased product identity. Vendor-reported chemistry and
evidence remain inspectable on the product. Preserve role-specific ontology links
and source-document references. Do not replace an existing concept's scientific
fields silently or create duplicate vendor products on retries. Only explicit
acceptance commits the reviewed records; completing intake returns their identities
to the original dialogue through the existing material journey.

Verify real PDF download/extraction, quotation grounding and units, review edits,
ontology scope, no canonical writes before acceptance, actor ownership, stale
source/refusal and retry behavior, and mobile confirmation/chat retention. Deploy
and check the actual 5193 flow with disposable records rather than editing the
scientist's current experiment.
