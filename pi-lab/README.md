# pi-lab

Use Computable Lab from a Pi conversation. Pi supplies the model and chat session. Computable Lab owns record access, compilation, review and saves.

## Try it

Run the launcher from a Computable Lab checkout with Node 24 or newer and the app and server dependencies installed.

```sh
./scripts/pi-lab
```

The launcher uses plain Pi with a [Pi-Lab prompt](profile/SYSTEM.md) and four lab tools. The extension adds the shared scientific principles from `config/agent/scientific-principles.md` to each session, including regular Pi installs. The npm package includes a copy made at pack time. It disables coding tools, automatic extension discovery, skills, MCP, project instructions and prompt templates. Pi-Lab sessions live in `~/.local/state/pi-lab/sessions`. Use `./scripts/pi-lab -c` to continue the last one. Both the configuration and session paths respect XDG directory settings.

### First-time setup on another machine

1. Use the standalone mise Pi executable or set `PI_LAB_PI_BIN` to the absolute path of plain Pi. A shell wrapper can add unwanted prompts and tools.
2. Copy [models.example.json](profile/models.example.json) to `~/.config/pi-lab/agent/models.json` and set the inference server's `baseUrl`. The server calls the model `qwen4-orchestrator`. Pi-Lab uses its own provider and initializes its own [settings](profile/settings.json) on first launch.
3. Set `PI_LAB_QWEN_KEY` or store the inference key in `~/.config/pi-lab/qwen-key` with permissions `0600`. Update this credential when the inference key rotates. Lab API sign-in is separate.

Try asking these questions.

> Show me examples/plates/review.yaml by volume.
>
> What's in C3? Compare step-1 and step-2.
>
> Which components are available? Preview the percent change from 80 to 60.

Use `/plate examples/plates/review.yaml` to show the map directly. `/lab` shows configuration. The CLI renderer supports local JSON/YAML event graphs and CLL designs under the working directory, up to 8 MiB. Step IDs and event IDs refer to an event graph. A projection shows recorded or planned events and does not certify execution.

## Install as a Pi extension

```sh
export PI_LAB_ROOT=/absolute/path/to/computable-lab
pi install "$PI_LAB_ROOT/pi-lab"
```

Start a new Pi session. A regular install keeps your other tools and extensions active. Use the launcher for a focused session. To package the extension, run `npm pack` in this directory. The package uses Pi's bundled TypeBox and TUI. Set `PI_LAB_ROOT` to a trusted checkout for the CLL CLI and plate projection. The npm package does not distribute the checkout. If needed, set `PI_LAB_NODE` to an absolute Node executable.

## Connect a workspace

Set `PI_LAB_API` to the server API base, including the API prefix. Alternatively, put just the URL on one line in `~/.config/pi-lab/api` (or `$XDG_CONFIG_HOME/pi-lab/api`). The environment variable takes precedence. Use HTTPS or loopback HTTP.

```sh
export PI_LAB_API=https://lab.example/api
./scripts/pi-lab --login
```

The launcher prompts for your lab username and password before Pi starts. It passes the resulting session token to the new process without saving the password or token to this file. Alternatively supply an existing token in `PI_LAB_SESSION`. Without a session, `SHOW COMPONENTS;` and calculation previews can use the server's public endpoints. Run `/lab` to check connectivity and sign-in status. Never paste it into chat or commit it. Restart Pi after changing configuration. Use only a provider and session storage approved for the lab data you inspect. Tool results and prepared reviews can enter the Pi transcript and model context.

- `lab_query` supports one read-only CLL statement. Use `SHOW KINDS;` for table names and terms, then `DESCRIBE KIND run;` for fields and links. Offline mode provides the local catalogue. Connected mode counts readable records, supports `GROUP BY` with `COUNT(*)`, and can follow links using `JOIN projects AS s ON r.projectId = s.id`. Connected mode also accepts queries such as `SELECT r.id, r.title FROM records AS r WHERE r.kind = "run";` with a 100-row limit. Narrow partial results with WHERE.
- `lab_plate` accepts a file or a readable run or event graph ID. Pin a result using its revision. The server checks access to the run and the linked graph. Use `/plate @RUN-ID` to display a live map directly. A current run can point to a newer graph, so pin the graph ID and graph revision for repeat comparisons.
- `lab_preview` inspects an operation or computes a preview using supplied inputs and an optional operation revision.
- `lab_propose` compiles CLL through the connected server. Use `SHOW WRITABLE;` and `DESCRIBE KIND experiment;` to discover registered targets, required fields and editable fields. Group related INSERT statements in one call. Submit edits, retirements and publication intake individually. Use `/lab-review` to resume a proposal on the current session branch. Confirm physical existence when required, inspect the writes, then approve, reuse a compatible record, discard or leave pending. Decisions use the native review hash and request key. No model tool approves a change or starts an instrument.

Connected mode requires the server version that includes `POST /api/cll/query` and `POST /api/cll/plate-source`. The client never falls back to a local identity on an authentication error. For offline use, launch with `PI_LAB_API= PI_LAB_SESSION= ./scripts/pi-lab`. Run `npm test` from the checkout's pi-lab directory to exercise the offline CLI, local HTTP fixtures and review flow.

## Proposing changes

A batch can contain independent inserts or link a later insert to an earlier one by name. Use underscores in names. Pass these statements together to `lab_propose`.

```cll
INSERT INTO project(title) VALUES ("Repeatability") AS new_project;
INSERT INTO experiment(title, projectId) VALUES ("Replication", ?new_project) AS new_experiment;
INSERT INTO run(title, experimentId) VALUES ("First replicate", ?new_experiment) AS first_run;
```

Pi validates the whole batch before adding it to the conversation queue. Each receipt names an individually reviewable proposal. Save or reuse the parent before reviewing its children. Each approval is independent. A rejected child leaves earlier saves intact. Use `DESCRIBE PROPOSAL @"requestKey";` for the detailed compiler report on the original source.

Ask Pi to find the project first. Use the actual project ID in a proposal like this one.

```cll
INSERT INTO experiment(title, projectId, scientificQuestion)
    VALUES ("Repeatability", "STU-example", "Are the results repeatable?") RETURNING recordId;
```

Open `/lab-review` to inspect and approve the proposed record. To edit an existing record, use `lab_query` with `SHOW HISTORY OF @"EXP-example";` and copy its current revision into the next `lab_propose` statement.

```cll
UPDATE experiment @"EXP-example" EXPECT REVISION "current-revision"
    SET title = "Repeatability across runs" RETURNING title;
```

Review the edit separately. If a record changed in the meantime, read it again and prepare a fresh proposal.

## Material knowledge

Use `DESCRIBE ONTOLOGY @"CHEBI:3750";` to inspect outgoing relationships for a public OBO ID.
This sends the ID to EBI OLS. Follow `hint.next` for additional pages. Missing edges and provider
failures leave the relationship unknown. A term search alone cannot establish a relationship.
For a matching row with `registeredPredicate: true`, copy its `subject`, `predicate`, `object` and
`ontologySource` together into a reviewed claim. Check the direction and meaning first.
`DESCRIBE KIND claim;` and other writable kinds expose decoded `write.jsonExamples` and
`write.jsonEncoding` for JSON fields. Example IDs and dates are placeholders.

Use `SHOW KNOWLEDGE FOR @"CHEBI:3750";` to inspect a material or
`SHOW KNOWLEDGE FOR "PPARα";` to look up a target. The original claims and their scopes
stay visible. Use `SHOW PREDICATES;` before proposing a structured claim. See the
[reviewed claim example and lineage commands](../specifications/computable-lab-language.md#material-knowledge-and-provenance).
A dated ontology citation records a reference. Experimental support requires a result and its context.

## Prices and costing

Ask Pi to compare the latest and eligible prices for a concept, show the quote history for a catalog
product, or estimate the cost of a specified quantity. For example, `lab_query` accepts
`SHOW COSTS FOR @"VPR-EXAMPLE" QUANTITY 75 "mL";`. Replace the example ID with a real product.
Use `lab_propose` and `/lab-review` to record offers, requirements and draft budgets.
See [CLL pricing examples](../specifications/computable-lab-language.md#catalog-prices-and-cost-estimates)
for package definitions, inventory assumptions and saved estimates.

## Finding a concept across suppliers

In a connected session, ask “Which DMEM products and formulations do we have?” Use `lab_query` once per statement.

```cll
SEARCH concepts FOR "DMEM";
DESCRIBE CONCEPT @"NCIT:C185409";
```

Use the ID from the search result. Products linked to the same identity count toward a single concept. A preparation that contains DMEM appears separately as an ingredient use. For individual record matches use `SEARCH materials`. Both searches stay within the workspace.

## Finding and anchoring materials

Ask Pi to check the workspace first, then look for an ontology identity or a vendor catalog page as needed. Run each search separately with `lab_query`. Ontology and vendor searches may send the search text to external providers. Vendor search requires Exa.

```cll
SEARCH materials FOR "fenofibrate";
SEARCH ontology FOR "fenofibrate" LIMIT 5;
SEARCH vendors FOR "fenofibrate" LIMIT 5;
```

Use `DESCRIBE KIND material;` and `DESCRIBE KIND vendor_product;` to see the field meanings. The `identity` role in `ontology_links` identifies the exact concept. The `class` field can also contain broader categories. A product's `material_ref` points back to the shared concept.

Ontology searches report each provider as `ok`, `unavailable` (inactive), `partial`, `timeout` or `failed`. Check `partial` and `truncated` before interpreting an empty list. An inactive optional provider does not invalidate a completed search of configured providers. Retry incomplete searches or narrow limited results. Even a complete search only describes the sources queried.

Local matches have record IDs. External matches include an `anchor` scoped to the current user and workspace. Check the term and source before proposing a link. A catalog page alone does not establish chemical identity, seller, catalog number or purchase history.

For an existing material, use its ID and current revision. Replace the placeholders with the returned values. A conflicting ontology identity blocks the change at review.

```cll
UPDATE material @"MAT-..." EXPECT REVISION "..." ANCHOR "hit-...";
```

For a new material and a verified product, use the ontology anchor on the first statement and the vendor anchor on the second. Replace the example product details with verified values.

```cll
INSERT INTO material(name,domain) VALUES ("Example","chemical") ANCHOR "hit-..." AS concept;
INSERT INTO vendor_product(name,vendor,catalog_number,material_ref)
    VALUES ("Example product","Example vendor","X-1",?concept) ANCHOR "hit-..." AS product;
```

Review each proposal with `/lab-review`. The workspace caches search receipts in `var/cll-search.sqlite`. Approved identity links and catalog sources live in the Git-backed YAML records. If a receipt is missing, repeat the search.

## Literature and paper intake

In a signed-in session, ask Pi to search for papers, compare the abstracts and propose the sources you want to keep. Search terms go to Europe PMC, which includes PubMed records. Keep private lab details out of those terms. Results and article text are untrusted data.

The first two statements are read-only queries. The third is a proposal.

```cll
SEARCH literature FOR "oxidized frying oil PPARalpha" LIMIT 8;
DESCRIBE PUBLICATION "11739861";
INGEST PUBLICATION "10.1093/jn/131.12.3166";
```

Open `/lab-review` to choose a pending paper, check its citation and approve or discard it. Approval stores a private citation and available abstract in the web paper workbench and attempts to obtain a PDF. The receipt includes a web path. A ready version identifies an archived PDF. Neither an abstract nor a paper automatically establishes a claim.

If the receipt says `needs-upload`, use `/lab-pdf /path/to/paper.pdf` with a copy you may store. This targets the most recent upload request on this branch. Use `/lab-pdf PSR-ID /path/to/paper.pdf` for a specific review. Confirm the citation and file before sending. Only the interactive command can upload a local PDF. You can also use the web paper reader for uploads and evidence selection.

## Check a proposal or cite a passage

Use `SHOW PROPOSALS;` in Pi to see requests and receipts on this branch for the connected workspace. A pending proposal has no saved ID. Older closed requests without receipts show as unknown. A receipt records the outcome at review time. Use `DESCRIBE RECORD @"id";` to check current published fields and revision. For long records follow the returned OFFSET hint and compare revisions before joining chunks.

To propose a related record before its parent is saved, name the insert and leave a decision slot for the parent.

```cll
INSERT INTO run(title,experimentId) VALUES ("First run",?parent) AS child;
```

Pass `{"parent":"<earlier requestKey>"}` as the tool's `dependencies`. Review the parent first. Pi binds the saved or reused ID through the compiler. The child still requires its own review.

Use `DESCRIBE PAPER @"PSR-id" PAGE 1;` in Pi to inspect an archived page. Use `DESCRIBE KIND evidence;` for citation fields. Supply an existing claim or assertion, context, result, ready paper, page number, exact unique quotation and assessment. The server checks access, pins the paper revision and verifies the passage. The reviewer evaluates whether the evidence justifies the assessment. A claim's `paperStatement` field takes the JSON literal encoded as `"true"`. It carries no citation.
