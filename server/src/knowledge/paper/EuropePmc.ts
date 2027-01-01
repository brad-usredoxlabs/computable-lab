import { paperPolicy } from './PaperAcquisition.js';

export async function searchEuropePmc(
  query: string,
  limit: number,
  signal: AbortSignal,
  abstractLimit = 500,
  synonyms = false,
) {
  const params = new URLSearchParams({
    query,
    format: 'json',
    pageSize: String(limit),
    resultType: 'core',
  });
  if (synonyms) {
    params.set('synonym', 'TRUE');
  }

  const res = await fetch(`${paperPolicy.europePmcSearch}?${params}`, { signal });
  if (!res.ok) throw new Error(`Europe PMC search failed: HTTP ${res.status}`);

  const json = (await res.json()) as {
    hitCount?: number;
    resultList?: { result?: Array<Record<string, unknown>> };
  };

  const articles = json.resultList?.result ?? [];
  const results = articles.map((article) => {
    const isOpenAccess = String(article.isOpenAccess ?? '') === 'Y';
    const inPMC = Boolean(article.pmcid);

    return {
      id: String(article.id ?? ''),
      source: String(article.source ?? ''),
      pmid: String(article.pmid ?? ''),
      pmcid: String(article.pmcid ?? ''),
      doi: String(article.doi ?? ''),
      title: String(article.title ?? ''),
      authorString: String(article.authorString ?? ''),
      journal: String(
        article.journalTitle ??
          (article.journalInfo as { journal?: { title?: string } })?.journal?.title ??
          '',
      ),
      pubYear: String(article.pubYear ?? ''),
      isOpenAccess,
      inPMC,
      citedByCount: article.citedByCount ?? 0,
      abstract: String(article.abstractText ?? '').slice(0, abstractLimit),
      url: article.pmcid
        ? `https://europepmc.org/article/PMC/${article.pmcid}`
        : article.pmid
          ? `https://europepmc.org/article/MED/${article.pmid}`
          : `https://europepmc.org/search?query=${encodeURIComponent(String(article.doi ?? ''))}`,
      fullTextUrl: inPMC ? `https://europepmc.org/article/PMC/${article.pmcid}` : null,
    };
  });

  return { results, total: json.hitCount ?? results.length };
}
