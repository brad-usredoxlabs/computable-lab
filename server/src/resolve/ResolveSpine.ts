/**
 * The resolve() spine.
 *
 * One implementation of term → ranked CURIE candidates, walking the six-tier
 * hierarchy (canonical term → local record → local OAK → remote OLS4 → vendor
 * → mint-local). Every consumer — the compiler's NounPhraseResolver, the UI
 * slash menu and copilot, and the agent's resolve tool — calls this so they
 * all agree on what a term resolves to. Output is always CURIE-typed; tier 5 is
 * a mint affordance.
 *
 * Ranking: tier dominates (base 1.2 / 1.0 / 0.8 / 0.6 / 0.4 / 0.05), then match
 * quality (exact > prefix > substring). The tier gap (0.2) exceeds the max
 * match bonus (0.15), so a canonical-term alias hit (tier 0) always outranks a
 * local substring hit (tier 1) or a remote exact hit (tier 3) — "prefer what
 * the lab already has," extended to lab-owned spelling variants (the F-praus
 * fix: aliases are authoritative).
 *
 * Local tiers (records, OAK) resolve fast/synchronously; remote tiers (OLS4,
 * vendor) run best-effort under a short timeout and are simply omitted when
 * they fail or the box is offline.
 */

import type { OntologyConfig, AppConfig } from '../config/types.js';
import type { RecordStore } from '../store/types.js';
import type {
  MaterialLevel,
  ProviderHit,
  RankedCandidate,
  ResolveOptions,
  ResolveProvider,
  ResolveSource,
  ResolveTier,
} from './types.js';
import { createOakProvider } from './providers/oak.js';
import { createOls4Provider } from './providers/ols4.js';
import { createLocalOboProvider, loadLocalOboSources } from './providers/localObo.js';
import { createRecordProvider } from './providers/records.js';
import { createTermProvider } from './providers/terms.js';
import { createVendorExaProvider } from './providers/vendorExa.js';

const TIER_BASE: Record<ResolveTier, number> = { 0: 1.2, 1: 1.0, 2: 0.8, 3: 0.6, 4: 0.4, 5: 0.05 };
const DEFAULT_LOCAL_TIMEOUT_MS = 1500;
const DEFAULT_REMOTE_TIMEOUT_MS = 2500;
const DEFAULT_LIMIT = 20;

/** Check if the local-obo tier should be mounted by reading the registry. */
export function localOboTierEnabled(registryPath?: string): boolean {
  try {
    const sources = loadLocalOboSources(registryPath);
    return sources.length > 0;
  } catch (_err) {
    return false;
  }
}

export interface ResolveSpineDeps {
  /** Include exact OLS labels and synonyms when curating an ontology reference. */
  exactOntologyMatches?: boolean;
  /** Ontology config (drives the OAK tier + OLS4 ontology restriction). */
  ontology?: OntologyConfig;
  /** Tier 0 — canonical term nodes (alias-first; the identity spine). */
  termProvider?: ResolveProvider;
  /** Tier 1 — existing workspace records (incl. previously-minted local terms). */
  recordProvider?: ResolveProvider;
  /** Tier 2 — shipped .obo sources from config/ontology-sources.yaml (same tier as OAK). */
  localOboProvider?: ResolveProvider;
  /** Tier 4 — vendor/catalog search. */
  vendorProvider?: ResolveProvider;
  /** Override timeouts (testing). */
  localTimeoutMs?: number;
  remoteTimeoutMs?: number;
}

export interface ResolveSpine {
  resolve(term: string, opts?: ResolveOptions): Promise<RankedCandidate[]>;
}

interface TierSpec {
  tier: ResolveTier;
  source: ResolveSource;
  provider: ResolveProvider;
  remote: boolean;
}

function matchBonus(term: string, label: string): number {
  const t = term.trim().toLowerCase();
  const l = label.trim().toLowerCase();
  if (!t || !l) return 0;
  if (l === t) return 0.15;
  if (l.startsWith(t)) return 0.08;
  if (l.includes(t)) return 0.02;
  return 0;
}

function tokens(value: string): string[] {
  // Split camelCase boundaries first (MatLyLu → Mat Ly Lu), then split on non-alnum
  const normalized = value.replace(/([a-z])([A-Z])/g, '$1 $2');
  return normalized.toLowerCase().match(/[a-z0-9]+/g)?.filter((token) => token.length > 1) ?? [];
}

function acronym(value: string): string | undefined {
  const ignored = new Set(['of', 'the', 'and', 'with']);
  const letters = tokens(value)
    .filter((token) => !ignored.has(token))
    .map((token) => token[0])
    .join('');
  return letters.length >= 2 ? letters : undefined;
}

function hasLexicalSupport(term: string, label: string, definition?: string): boolean {
  const t = term.trim().toLowerCase();
  const l = label.trim().toLowerCase();
  if (!t || !l) return false;
  if (l === t || l.startsWith(t) || l.includes(t) || t.includes(l)) return true;

  // Try with hyphens/spaces stripped (mat-ly-lu → matlylu)
  const tNaked = t.replace(/[-_.\s]+/g, '');
  const lNaked = l.replace(/[-_.\s]+/g, '');
  if (tNaked && lNaked && (lNaked.includes(tNaked) || tNaked.includes(lNaked))) return true;

  // Try singular/plural normalization (e.g. "cells" vs "cell")
  const tSingular = t.endsWith('s') ? t.slice(0, -1) : t;
  const lSingular = l.endsWith('s') ? l.slice(0, -1) : l;
  if (tSingular === lSingular || lSingular.startsWith(tSingular) || tSingular.includes(lSingular)) return true;

  const labelAcronym = acronym(label);
  if (labelAcronym && labelAcronym === t.replace(/[^a-z0-9]/g, '')) return true;

  const termTokens = tokens(term);
  if (termTokens.length === 0) return false;
  const labelTokens = new Set(tokens(label));
  // Also try singular forms of tokens for matching
  const labelTokensSingular = new Set([...labelTokens].map((tok) => tok.endsWith('s') ? tok.slice(0, -1) : tok));
  const termTokensSingular = termTokens.map((tok) => tok.endsWith('s') ? tok.slice(0, -1) : tok);
  const overlap = termTokensSingular.filter((tok) => labelTokensSingular.has(tok)).length;
  if (overlap / Math.max(termTokens.length, 1) >= 0.5) return true;

  if (definition) {
    const definitionTokens = new Set(tokens(definition));
    const definitionOverlap = termTokensSingular.filter((tok) => definitionTokens.has(tok) || definitionTokens.has(tok.endsWith('s') ? tok.slice(0, -1) : tok + 's')).length;
    return definitionOverlap / Math.max(termTokens.length, 1) >= 0.75;
  }
  return false;
}

function namespaceOf(hit: ProviderHit): string {
  if (hit.namespace) return hit.namespace;
  const curie = hit.curie ?? '';
  return curie.includes(':') ? (curie.split(':')[0] ?? '') : '';
}

/** Run a provider under a timeout, isolating failures to an empty result. */
async function runProvider(
  spec: TierSpec,
  term: string,
  limit: number,
  timeoutMs: number,
  namespaces?: string[],
  report?: ResolveOptions["onProvider"],
): Promise<ProviderHit[]> {
  const controller = new AbortController();
  const failures: string[] = [];
  let truncated = false;
  let hits: ProviderHit[] = [];
  let failed = false;
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    hits = await spec.provider(term, limit, controller.signal, namespaces, (issue, part) => {
      if (issue === 'failed') failures.push(part);
      else truncated = true;
    });
  } catch {
    failed = true;
  } finally {
    clearTimeout(timer);
  }
  report?.({
    source: spec.source,
    status: controller.signal.aborted ? 'timeout' : failed ? 'failed' : failures.length ? 'partial' : 'ok',
    ...(failures.length ? { failures: failures.sort() } : {}),
    ...(truncated ? { truncated } : {}),
  });
  return hits;
}

export function createResolveSpine(deps: ResolveSpineDeps = {}): ResolveSpine {
  const localTimeout = deps.localTimeoutMs ?? DEFAULT_LOCAL_TIMEOUT_MS;
  const remoteTimeout = deps.remoteTimeoutMs ?? DEFAULT_REMOTE_TIMEOUT_MS;

  const tiers: TierSpec[] = [];
  if (deps.termProvider) {
    tiers.push({ tier: 0, source: 'canonical-term', provider: deps.termProvider, remote: false });
  }
  if (deps.recordProvider) {
    tiers.push({ tier: 1, source: 'local-record', provider: deps.recordProvider, remote: false });
  }
  const oak = createOakProvider(deps.ontology);
  if (oak) {
    tiers.push({ tier: 2, source: 'oak', provider: oak, remote: false });
  }
  if (deps.localOboProvider) {
    tiers.push({ tier: 2, source: 'local-obo', provider: deps.localOboProvider, remote: false });
  }
  tiers.push({
    tier: 3,
    source: 'ols4',
    provider: createOls4Provider(deps.ontology?.localOntologies, deps.exactOntologyMatches),
    remote: true,
  });
  if (deps.vendorProvider) {
    tiers.push({ tier: 4, source: 'vendor', provider: deps.vendorProvider, remote: true });
  }

  async function resolve(term: string, opts: ResolveOptions = {}): Promise<RankedCandidate[]> {
    const trimmed = (term ?? '').trim();
    const limit = Math.min(Math.max(opts.limit ?? DEFAULT_LIMIT, 1), 100);
    const mint = mintAffordance(trimmed, opts.level);

    if (trimmed.length < 1) return [mint];

    const scope = opts.namespaces?.map(prefix => prefix.toLowerCase());
    const perTier = Math.max(limit, 5);
    const activeTiers = tiers.filter(spec =>
      (!opts.localOnly || !spec.remote) && (!opts.sources || opts.sources.includes(spec.source)));
    for (const source of opts.sources ?? []) {
      if (!activeTiers.some(spec => spec.source === source)) opts.onProvider?.({ source, status: 'unavailable' });
    }
    const results = await Promise.all(
      activeTiers.map(async (spec) => {
        const hits = await runProvider(
          spec,
          trimmed,
          perTier,
          spec.remote ? remoteTimeout : localTimeout,
          scope,
          opts.onProvider,
        );
        return hits
          .filter(hit => !scope || scope.includes(namespaceOf(hit).toLowerCase()))
          // Tier-0 canonical-term hits are already authoritative: the term
          // provider only returns records whose normalized alias matched, so the
          // loose lexical re-filter (which strips single-char tokens like "F" in
          // "F praus") must NOT drop them — it would lose "FPRAUS" as a query.
          .filter((hit) => spec.source === 'canonical-term' || hit.curie.toLowerCase() === trimmed.toLowerCase() ||
            (spec.source === 'ols4' && hit.matchedAlias === trimmed) || hasLexicalSupport(trimmed, hit.label, hit.definition) ||
            (spec.source === 'local-record' && hit.matchedAlias && hasLexicalSupport(trimmed, hit.matchedAlias)))
          .map((hit) => toCandidate(hit, spec, trimmed, opts.level));
      }),
    );

    // Dedupe by CURIE, keeping the highest-scoring instance.
    const byCurie = new Map<string, RankedCandidate>();
    for (const candidate of results.flat()) {
      if (!candidate.curie) continue;
      const existing = byCurie.get(candidate.curie);
      if (!existing || candidate.score > existing.score) {
        byCurie.set(candidate.curie, candidate);
      }
    }

    const query = trimmed.toLowerCase();
    const exact = (hit: RankedCandidate) => hit.curie.toLowerCase() === query ||
      hit.label.toLowerCase() === query || hit.matchedAlias?.toLowerCase() === query;
    const ranked = [...byCurie.values()].sort((a, b) =>
      (deps.exactOntologyMatches ? Number(exact(b)) - Number(exact(a)) : 0) || b.score - a.score
    ).slice(0, limit);
    ranked.push(mint);
    return ranked;
  }

  return { resolve };
}

function toCandidate(
  hit: ProviderHit,
  spec: TierSpec,
  term: string,
  wantLevel?: MaterialLevel,
): RankedCandidate {
  const level = hit.level ?? 'unknown';
  const levelBonus = wantLevel && level === wantLevel ? 0.03 : 0;
  return {
    curie: hit.curie,
    label: hit.label,
    namespace: namespaceOf(hit),
    tier: spec.tier,
    level,
    score: TIER_BASE[spec.tier] + Math.max(matchBonus(term, hit.label), spec.source === 'local-record' && hit.matchedAlias ? matchBonus(term, hit.matchedAlias) : 0) + levelBonus,
    source: spec.source,
    ...(hit.uri ? { uri: hit.uri } : {}),
    ...(hit.definition ? { definition: hit.definition } : {}),
    ...(hit.matchedAlias ? { matchedAlias: hit.matchedAlias } : {}),
    ...(hit.termKind ? { termKind: hit.termKind } : {}),
    ...(hit.domain ? { domain: hit.domain } : {}),
    ...(hit.formulationDeclared ? { formulationDeclared: hit.formulationDeclared } : {}),
  };
}

/**
 * Build the spine from the server's AppContext (typed structurally to avoid a
 * cycle). All three consumers — HTTP handler, MCP tool, compiler — call this so
 * they share one tier configuration and therefore agree on every resolution.
 */
export function createResolveSpineFromContext(ctx: {
  store: RecordStore;
  appConfig?: { ontology?: OntologyConfig } | undefined;
  /** Live config accessor so the tier-4 Exa vendor provider reads a freshly-pasted key. */
  getAppConfig?: () => AppConfig | undefined;
  localOboRegistryPath?: string;
  extraRecordKinds?: string[];
  exactOntologyMatches?: boolean;
  remoteTimeoutMs?: number;
}): ResolveSpine {
  const deps: ResolveSpineDeps = {
    termProvider: createTermProvider(ctx.store),
    recordProvider: createRecordProvider(ctx.store, undefined, ctx.extraRecordKinds),
  };
  if (ctx.exactOntologyMatches) deps.exactOntologyMatches = true;
  if (ctx.remoteTimeoutMs !== undefined) deps.remoteTimeoutMs = ctx.remoteTimeoutMs;
  if (ctx.appConfig?.ontology) deps.ontology = ctx.appConfig.ontology;
  if (ctx.getAppConfig) deps.vendorProvider = createVendorExaProvider(ctx.getAppConfig);
  // Conditional mount of local-obo tier — only when at least one source is enabled
  if (ctx.localOboRegistryPath && localOboTierEnabled(ctx.localOboRegistryPath)) {
    deps.localOboProvider = createLocalOboProvider({ registryPath: ctx.localOboRegistryPath });
  } else if (!ctx.localOboRegistryPath && localOboTierEnabled()) {
    deps.localOboProvider = createLocalOboProvider();
  }
  return createResolveSpine(deps);
}

function mintAffordance(term: string, level?: MaterialLevel): RankedCandidate {
  return {
    curie: '',
    label: term ? `Create local term “${term}”` : 'Create local term',
    namespace: 'local',
    tier: 5,
    level: level ?? 'concept',
    score: TIER_BASE[5],
    source: 'mint',
    mint: { label: term },
  };
}
