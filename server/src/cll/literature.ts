import { parseCll, type Literature } from './index.js';
import { searchEuropePmc } from '../knowledge/paper/EuropePmc.js';
import { normalizeChoice, PaperInputError } from '../knowledge/paper/PaperAcquisition.js';

async function lookup(query: string, limit: number, length: number) {
  try {
    return await searchEuropePmc(query, limit, AbortSignal.timeout(15000), length);
  } catch {
    throw new PaperInputError('Europe PMC search unavailable. Retry later.');
  }
}

async function publication(value: string) {
  const id = value.replace(/^PMID:\s*/i, '').toUpperCase();
  const pmid = /^\d{1,10}$/.test(id);
  const pmc = /^PMC\d{1,12}$/.test(id);
  const doi = pmid || pmc ? undefined : normalizeChoice({ method: 'doi', value }).value;
  const query = pmid ? `EXT_ID:${id} AND SRC:MED` : pmc ? `PMCID:${id}` : `DOI:"${doi}"`;
  const { results } = await lookup(query, 5, 24000);
  const match = results.find((p) =>
    pmid ? p.pmid === id : pmc ? p.pmcid === id : p.doi.toLowerCase() === doi,
  );
  if (!match) throw new PaperInputError('No exact Europe PMC match. Check the PMID, PMCID or DOI.');
  return match;
}

export async function readLiterature(s: Literature, limit: number) {
  if (s.action === 'INGEST')
    throw new PaperInputError('Use lab_propose to request paper intake. Queries cannot save papers.');
  if (s.action === 'DESCRIBE')
    return {
      rows: [await publication(s.value)],
      hint: 'Bibliographic metadata and abstract only. No PDF has been inspected.',
    };
  const { results, total } = await lookup(s.value, Math.min(limit, s.limit ?? 8), 500);
  return {
    rows: results,
    partial: total > results.length,
    hint: {
      total,
      source: 'Europe PMC',
      abstracts: 'Excerpts only. Use DESCRIBE PUBLICATION with the PMID, PMCID or DOI.',
    },
  };
}

// Proposal generation only reads public metadata. Native paper selection is a write.
export async function proposePublication(source: string) {
  let doc;
  try {
    doc = parseCll(source.trimEnd().endsWith(';') ? source : source + '\n;');
  } catch {
    throw new PaperInputError('Use INGEST PUBLICATION "PMID or DOI";');
  }
  const [s] = doc.statements;
  if (doc.statements.length !== 1 || s?.kind !== 'literature' || s.action !== 'INGEST')
    throw new PaperInputError('Propose exactly one INGEST PUBLICATION statement.');
  const p = await publication(s.value);
  const selection = p.doi
    ? normalizeChoice({ method: 'doi', value: p.doi })
    : p.isOpenAccess && /^PMC\d+$/.test(p.pmcid)
      ? normalizeChoice({ method: 'url', value: `https://europepmc.org/articles/${p.pmcid}?pdf=render` })
      : p.abstract.trim() && /^\d+$/.test(p.pmid)
        ? normalizeChoice({ method: 'url', value: 'https://pubmed.ncbi.nlm.nih.gov/' + p.pmid + '/' })
        : null;
  if (!selection)
    throw new PaperInputError('No DOI or open PMC PDF available. Upload a permitted copy in Paper Intake.');
  return {
    operation: 'INGEST',
    selection,
    title: p.title,
    year: p.pubYear,
    pmid: p.pmid,
    pmcid: p.pmcid,
    url: p.url,
    authors: p.authorString,
    journal: p.journal,
    abstract: p.abstract,
  };
}
