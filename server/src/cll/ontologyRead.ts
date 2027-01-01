import { predicates } from './scientificLinks.js';
import type { ChatRead } from './chatRead.js';

type Node = { iri: string; label: string };
type Edge = { source: string; target: string; uri: string; label: string };

function reference(uri: string, label: string) {
  const match = /^https?:\/\/purl\.obolibrary\.org\/obo\/([A-Za-z][A-Za-z0-9]*)_([\w.-]+)$/.exec(uri);
  if (match) return { kind: 'ontology', namespace: match[1], id: match[1] + ':' + match[2], label };
  if (uri === 'http://www.w3.org/2000/01/rdf-schema#subClassOf')
    return { kind: 'ontology', namespace: 'rdfs', id: 'rdfs:subClassOf', label };
  return { uri, label };
}

// OLS graphs include neighbors of neighbors. Only publish outgoing edges of the exact term.
export async function ontologyRead(
  id: string,
  offset: number,
  limit: number,
  scope?: string[],
): Promise<ChatRead> {
  const match = /^([A-Za-z][A-Za-z0-9]{0,31}):([A-Za-z0-9_][\w.-]{0,127})$/.exec(id);
  if (!match) return { rows: [], error: 'Use a public OBO identifier such as @"GO:0008150".' };
  const ontology = match[1]!.toLowerCase();
  if (scope?.length && !scope.some((key) => key.toLowerCase() === ontology))
    return { rows: [], error: 'Ontology outside the configured search scope.' };
  const iri = 'http://purl.obolibrary.org/obo/' + ontology.toUpperCase() + '_' + match[2];
  const url =
    'https://www.ebi.ac.uk/ols4/api/ontologies/' +
    ontology +
    '/terms/' +
    encodeURIComponent(encodeURIComponent(iri)) +
    '/graph';
  const unavailable: ChatRead = {
    rows: [],
    partial: true,
    hint: 'OLS could not verify this term. Relationships are unknown.',
  };
  try {
    const response = await fetch(url, { signal: AbortSignal.timeout(8000), redirect: 'error' });
    if (!response.ok) return unavailable;
    const { nodes, edges } = (await response.json()) as { nodes: Node[]; edges: Edge[] };
    if (!Array.isArray(nodes) || !Array.isArray(edges)) return unavailable;
    const labels = new Map(nodes.map((n) => [n.iri, n.label]));
    const name = labels.get(iri);
    if (typeof name !== 'string' || !name) return unavailable;
    const subject = reference(iri, name);
    const ontologySource = { url, accessed: new Date().toISOString().slice(0, 10) };
    const outgoing = edges.filter((e) => e.source === iri);
    const rows = outgoing.slice(offset, offset + limit).map((edge) => {
      const label = labels.get(edge.target);
      if (
        typeof label !== 'string' ||
        !label ||
        typeof edge.uri !== 'string' ||
        !edge.uri ||
        typeof edge.label !== 'string' ||
        !edge.label
      )
        throw Error('Incomplete edge');
      const predicate = reference(edge.uri, edge.label);
      const registered = predicate.id && predicates.getById(predicate.id);
      return {
        subject,
        predicate: registered ? { ...predicate, label: registered.label } : predicate,
        object: reference(edge.target, label),
        ontologySource,
        registeredPredicate: !!registered,
      };
    });
    const end = offset + rows.length;
    return {
      rows,
      partial: end < outgoing.length,
      hint: {
        subject,
        ontologySource,
        scope: 'Outgoing OLS graph edges only. Missing edges are unknown.',
        ...(end < outgoing.length
          ? { next: 'DESCRIBE ONTOLOGY @' + JSON.stringify(id) + ' OFFSET ' + end + ';' }
          : {}),
      },
    };
  } catch {
    return unavailable;
  }
}
