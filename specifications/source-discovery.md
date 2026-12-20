# Add a source

The stop answers one question. Which document should this review use?

## Entry and completion

- Ingestion → Documents accepts a file or search. The route also supports `/ingestion/vendor-pdf?purpose=equipment&q=Scout`. Opening a link only prefills the form.
- The protocol workbench sets the purpose to protocol. A ready checkpoint resumes without another search. The controller projects Add a source before protocol review using the workbench action and the actor's native checkpoint. The current reviewer must still be able to read the matching source.
- Selecting an existing document checks access on the server and saves its reference without downloading it again. A result click that saves a new document uses the existing acquisition handlers.
- A suggestion cannot create a record, accept a protocol, change an attached method or mark the stop complete. Domain review and compilation remain separate.

## Discovery

The initial saved search matches terms against the title, vendor and ID of up to 100 visible documents, with up to five matches displayed. When a match exists or the local lookup fails, web search requires an explicit choice. Otherwise Search uses Exa. Avoid entering confidential terms. Use upload for documents behind private links.

The searchable purposes and phrases live in `config/journey/source-discovery.yaml`. Planning on the configured local model selects an allowed purpose or phrase. The server appends missing terms to the submitted search words. It preserves explicit vendor filters and filters invalid web links. The search planner receives no chat transcript or private run details. The chat surface can see the submitted search, selected purpose and up to five result titles. Chat does not automatically submit a web request.

After Exa returns, title overlap and vendor metadata order results. The local model can recommend one of the leading three titles. The two inference requests share a 1.9 second budget, separate from Exa latency. Unavailable, late and invalid responses fall back to deterministic behavior. Expand the search summary to inspect the exact outgoing query.

## Qualification

The source discovery browser test uses intercepted results. The protocol review inspection test uses a previously attached document. Neither test evaluates relevance. For future discovery benchmarks, pair each public example with a realistic search request, destination, expected source and any misleading results. Track top-three retrieval, wrong document versions, time to first useful result, fallback frequency and user corrections separately from the extraction benchmark.
