import { retrievalTools } from './discoveryReads.js';
import { jobMessages } from './universalPrompt.js';
import { readFileSync } from 'node:fs';
import { parse } from 'yaml';
import { z } from 'zod';
import type { ComponentCatalogue } from '../agent-runtime/ComponentCatalogue.js';
import { hash, projectComponents, projectForPlanning } from '../agent-runtime/ComponentProjection.js';
import type { SurfacesRegistry, SurfaceSpec } from '../surfaces/surfaces.js';
import type { CompletionRequest, InferenceClient, ToolDefinition } from './types.js';

const positive = z.number().int().positive();
const strings = z.array(z.string().min(1)).min(1);
export const discoveryPolicy = z
  .strictObject({
    enabled: z.boolean(),
    batchSize: positive,
    resultBytes: positive,
    resultTokens: positive,
    readRounds: positive,
    historyDecisions: positive,
    historyTokens: positive,
    narrowing: z.strictObject({ summaryBytes: positive }),
    instructions: z.string().min(1),
    capabilityTool: z.string().min(1),
    surfaceTool: z.string().min(1),
    componentTool: z.string().min(1),
    sections: z.record(z.string(), strings),
    planning: z.strictObject({ sections: strings, indexFields: strings }),
    grounding: z.strictObject({ fields: strings }),
    navigationPrefixes: strings,
    scopeSuffixes: strings,
    journeyLookup: z.strictObject({
      origins: strings,
      connectors: strings,
      maxPromptChars: positive,
      maxRequestBytes: positive,
      timeoutMs: positive,
      maxTokens: positive,
      maxRouteSteps: positive,
      instruction: z.string().min(1),
    }),
  })
  .parse(parse(readFileSync(new URL('../../../config/agent/surface-discovery.yaml', import.meta.url), 'utf8')));

// A planning selection may only name declared sections, so the policy file
// cannot widen a model request past the field lists above.
for (const section of discoveryPolicy.planning.sections)
  if (!discoveryPolicy.sections[section])
    throw new Error(`Unknown planning section in surface-discovery.yaml: ${section}`);

const policy = discoveryPolicy;
// Count each UTF-8 byte as at most one content token on byte-fallback models.
export const discoveryBudget = Math.min(policy.resultBytes, policy.resultTokens);
const names = z.array(z.string().min(1).max(160)).min(1).max(policy.batchSize);
export const queryInput = z.union([
  z.strictObject({ query: z.string().trim().min(1).max(256) }),
  z.strictObject({ ids: names }),
]);
const sectionInput = z.strictObject({
  ids: names,
  section: z.enum(Object.keys(policy.sections) as [string, ...string[]]),
});
const ids = {
  type: 'array',
  items: { type: 'string', minLength: 1, maxLength: 160 },
  minItems: 1,
  maxItems: policy.batchSize,
};
const surfaceParams = {
  type: 'object',
  properties: { query: { type: 'string', minLength: 1, maxLength: 256 }, ids },
  oneOf: [{ required: ['query'] }, { required: ['ids'] }],
  additionalProperties: false,
};
const componentParams = {
  type: 'object',
  properties: { ids, section: { type: 'string', enum: Object.keys(policy.sections) } },
  required: ['ids', 'section'],
  additionalProperties: false,
};
function tool(name: string, description: string, parameters: Record<string, unknown>): ToolDefinition {
  return { type: 'function', function: { name, description, parameters } };
}
export const lookupTool = tool('lookup_surfaces', policy.surfaceTool, surfaceParams);
export const contractTool = tool('component_catalogue', policy.componentTool, componentParams);
export const capabilityTool = tool('lookup_capabilities', policy.capabilityTool, surfaceParams);
export const describeTool = tool('describe_tool', 'Inspect one capability by exact ID for prerequisites, effects and version. No execution.', {
  type:'object',additionalProperties:false,required:['ids'],properties:{ids:{...ids,maxItems:1}},
});
export const discoveryTools = [lookupTool, contractTool, capabilityTool, describeTool, ...retrievalTools];
// Exhausting reads must preserve the scoped terminal schema, including
// intended use, project reasoning and native proposals.
export function withoutDiscovery(tools: ToolDefinition[], forced = false): ToolDefinition[] {
  return tools
    .filter((t) => !discoveryTools.some((d) => d.function.name === t.function.name))
    .map((t) => {
      if (!forced || t.function.name !== 'agent_intent') return t;
      const copy = structuredClone(t);
      const fields = copy.function.parameters.properties as Record<string, { enum?: string[] }>;
      delete fields.discovery;
      if (fields.intent?.enum) fields.intent.enum = fields.intent.enum.filter((i) => i !== 'discover');
      return copy;
    });
}
export function withDiscoveryIntent(terminal: ToolDefinition, offered = discoveryTools): ToolDefinition {
  const def = structuredClone(terminal);
  const fields = def.function.parameters.properties as Record<string, Record<string, unknown>>;
  fields.intent = { ...fields.intent, enum: [...(fields.intent!.enum as string[]), 'discover'] };
  fields.discovery = {
    description: offered.map(t=>t.function.name+' — '+t.function.description).join('\n'),
    type: 'object',
    properties: {
      tool: { type: 'string', enum: offered.map((t) => t.function.name) },
      query: surfaceParams.properties.query,
      ids,
      section: componentParams.properties.section,
    },
    required: ['tool'],
    additionalProperties: false,
  };
  return def;
}
const normalize = (s: string) =>
  s
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();

export const decisionHistoryKey = Symbol('conversation surface decisions');
export interface SurfaceDecision {
  revision: string;
  ids: string[];
  unresolved: boolean;
  contracts?: Array<{ id: string; section: string; revision: string }>;
}
export function recentDecisions(decisions: SurfaceDecision[]): SurfaceDecision[] {
  const kept: SurfaceDecision[] = [];
  // UTF-8 bytes are a conservative token ceiling, including JSON punctuation.
  // Newest first. A resolved choice also supersedes the preceding question.
  for (const d of decisions) {
    if (d.unresolved && kept.length) continue;
    if (kept.some((k) => k.revision !== d.revision)) break;
    if (kept.some((k) => k.ids.some((id) => d.ids.includes(id)))) continue;
    if (
      kept.length === policy.historyDecisions ||
      Buffer.byteLength(JSON.stringify([...kept, d])) > policy.historyTokens
    )
      break;
    kept.push(d);
  }
  return kept;
}
/** Prefer the validated live readiness envelope when the static destination
 * contract would consume the entire read budget. Its sections can be fetched separately. */
export function boundedContinuation(value: unknown): string {
  if (
    value &&
    typeof value === 'object' &&
    'readiness' in value &&
    'component' in value &&
    Buffer.byteLength(JSON.stringify(value)) > discoveryBudget
  ) {
    const component = value.component;
    return boundedDiscovery({
      readiness: value.readiness,
      component: component && typeof component === 'object' && 'id' in component ? component.id : null,
      details: 'Use component_catalogue to inspect a static section.',
    });
  }
  return boundedDiscovery(value);
}
/** The only catalogue shape a journey-planner model request may receive: the
 * declared planning sections for server-selected candidates plus the compact
 * index entry for every other registered component. Full contracts stay on the
 * server, where the compiler validates the proposal. */
export function projectCatalogueForPlanning(catalogue: ComponentCatalogue, candidateIds: readonly string[]) {
  return projectForPlanning(catalogue, candidateIds, {
    indexFields: policy.planning.indexFields,
    sections: policy.sections,
    planning: policy.planning.sections,
  });
}

/** The declared fields the active-component dialogue may keep for the component
 * it is discussing. Everything else stays server-side. */
export function groundingFields(): readonly string[] {
  return policy.grounding.fields;
}

export function boundedDiscovery(value: unknown): string {
  const json = JSON.stringify(value) ?? 'null';
  return Buffer.byteLength(json) <= discoveryBudget
    ? json
    : JSON.stringify({
        status: 'unavailable',
        error: 'Inspection exceeds the response budget. Request a narrower section or fewer IDs.',
      });
}
export function navigationPrefix(prompt:string) {
  const text=prompt.trim().toLowerCase().replace(/^please\s+/, '');
  return policy.navigationPrefixes.find(p=>text.startsWith(p+' '));
}
function match(s: SurfaceSpec, query: string) {
  const q = normalize(query);
  if (!q) return;
  if ([s.path, ...(s.paths ?? [])].includes(query)) return { score: 110, reason: 'path' };
  if (s.chatNavigation?.names?.some(a => normalize(a) === q) ||
      Object.entries(s.chatNavigation?.views ?? {}).some(([id, names]) =>
        [id,...names].some(a => normalize(a) === q))) return { score: 100, reason: 'alias' };
  if (s.aliases?.some((a) => normalize(a) === q)) return { score: 100, reason: 'alias' };
  if (s.id === query || normalize(s.label) === q || normalize(s.id) === q)
    return { score: 95, reason: 'id or label' };
  const words = q.split(' ');
  for (const [score, reason, fields] of [
    [70, 'name keywords', [s.id, s.label, s.path, ...(s.aliases ?? [])]],
    [40, 'role keywords', [s.aiRole ?? '', ...(s.objectTypes ?? []), ...(s.selectableKinds ?? [])]],
  ] as const) {
    const vocabulary = new Set(normalize(fields.join(' ')).split(' '));
    if (words.every((w) => vocabulary.has(w))) return { score, reason };
  }
  return undefined;
}
function describe(s: SurfaceSpec, reason: string) {
  return {
    id: s.id,
    label: s.label,
    path: s.path,
    reason,
    role: s.aiRole,
    names: s.chatNavigation?.names,
    views: s.chatNavigation?.views,
    objectTypes: s.objectTypes,
    selectableKinds: s.selectableKinds,
    params: s.params ?? {},
    navigationReview: s.navigationReview,
    scopedSurface: s.scopedSurface,
    component: s.taskAdapter,
  };
}
/** Journey route shapes are module-level and exported: the discovery object
 * returned by createSurfaceDiscovery exposes `journey`, whose inferred return
 * type names these types, and declaration emit can only reference exported
 * names. Pure type declarations — no runtime surface, no policy. */
export type JourneyEdge = { id: string; from: string; to: string; title: string; bindings: Record<string, string> };
export interface JourneyRoute {
  id: string; entry: string; destination: string;
  from: string; purpose: string; next: string; step: string;
  components: string[]; titles: string[]; edges: JourneyEdge[];
}
export function createSurfaceDiscovery(
  registry: SurfacesRegistry,
  catalogue?: () => Promise<ComponentCatalogue>,
) {
  const surfaces = registry.list().sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  const revision = hash(surfaces);
  const prefix = [
    policy.instructions,
    'Surface index (id | label | path)',
    ...surfaces.map((s) => [s.id, s.label, s.path].join(' | ')),
  ].join('\n');
  function resolve(input: unknown, selection?: string[]) {
    const args = queryInput.parse(input);
    const scoped = selection ? surfaces.filter((s) => selection.includes(s.id)) : surfaces;
    const ranked =
      'ids' in args
        ? [...new Set(args.ids)].flatMap((id) =>
            scoped.filter((s) => s.id === id).map((s) => ({ s, score: 110, reason: 'id' })),
          )
        : scoped
            .flatMap((s) => {
              const m = match(s, args.query);
              return m ? [{ s, ...m }] : [];
            })
            .sort((a, b) => b.score - a.score);
    const candidates = ranked.slice(0, policy.batchSize).map((r) => describe(r.s, r.reason));
    const best = ranked.filter((r) => r.score === ranked[0]?.score);
    const decision: SurfaceDecision = {
      revision,
      ids: best.slice(0, policy.batchSize).map((r) => r.s.id),
      unresolved: 'query' in args && best.length > 1,
    };
    const missingIds = 'ids' in args ? args.ids.filter((id) => !candidates.some((c) => c.id === id)) : [];
    return { status:candidates.length?'available':'no-match', candidates, decision, ...(missingIds.length ? { missingIds } : {}) };
  }
  function navigation(prompt: string, previous?: SurfaceDecision) {
    const text = prompt
      .trim()
      .replace(/[.!?]+$/, '')
      .trim()
      .toLowerCase()
      .replace(/^please\s+/, '');
    const start = navigationPrefix(text);
    if (!start && (!previous?.unresolved || previous.revision !== revision)) return;
    let term = (start ? text.slice(start.length) : text).trim().replace(/^(?:the|a|an)\s+/, '');
    const suffix = policy.scopeSuffixes.find((s) => term.endsWith(' ' + s));
    if (suffix) term = term.slice(0, -suffix.length).trim();
    // Compound instructions, record references and in-page tabs use the normal compiler.
    if (!term || term.length > 256 || /[,;\n@#]|\b[a-z]{2,}-\d/i.test(term)) return;
    if (!start) term = term.replace(/\s+one$/, '');
    const result = resolve({ query: term }, start ? undefined : previous?.ids);
    // A conjunction can also belong to the full registered name of one surface.
    if (/\b(and|then|tab|well|step)\b/.test(term) &&
        !result.candidates.some(c => c.reason === 'id or label' || c.reason === 'alias' || c.reason === 'path')) return;
    if (!start && !result.candidates.length) return;
    // "Open" also acts on records. Only intercept unmatched requests with explicit navigation language.
    if (!result.candidates.length && start === 'open' && !/\b(surface|workbench|page)\b/.test(term)) return;
    const view = Object.entries(result.candidates[0]?.views ?? {}).find(([id,names]) =>
      [id,...names].some(alias => normalize(alias) === normalize(term)))?.[0];
    return {...result, view};
  }
  async function journey(prompt: string, origin: string, model: string, client: InferenceClient) {
    const routing = policy.journeyLookup;
    // Origins are declared policy data. A '*' in a declared pattern matches
    // exactly one path segment, so '/runs/*/gc' admits the GC-scoped run
    // threads without hardcoding any surface or route here.
    const originAdmitted = routing.origins.some(o => {
      if (!o.includes('*')) return o === origin;
      const pattern = o.split('/'), actual = origin.split('/');
      return pattern.length === actual.length && pattern.every((part, i) => part === '*' || part === actual[i]);
    });
    if (!catalogue || !originAdmitted || prompt.length > routing.maxPromptChars) return;
    const words = ' ' + normalize(prompt) + ' ';
    if (!routing.connectors.some(c => words.includes(' ' + c + ' '))) return;
    // Only advertise registered transitions with installed endpoints and a standalone chat entry.
    // Selection cannot bind records or authorize the downstream operation.
    const installed = (await catalogue()).components.filter(c => c.availability.installed && c.surface && c.contract);
    const routes: JourneyRoute[] = [];
    for (const source of installed) {
      const contract = source.contract!;
      const entry = registry.get(source.surface!.id);
      if (contract.chatEntry !== 'compiled-surface' || !entry || entry.navigationReview || Object.keys(entry.params ?? {}).length ||
          contract.continuation?.entry.requiredInputs.length) continue;
      // Compose routes from the individually declared handoffs, transitively and
      // bounded by maxRouteSteps. Every hop is a declaration read; nothing here
      // invents a destination, a binding or a route-specific branch. A route ID
      // names the source plus each declared edge, with intermediate components
      // between hops, so a single hop keeps its original source/edge identity.
      const walk = (node: (typeof installed)[number], edgePath: JourneyEdge[], components: string[]) => {
        if (edgePath.length) {
          const last = installed.find(c => c.id === components[components.length - 1])!;
          const lastSurface = last.surface && registry.get(last.surface.id);
          const segments = [components[0]!];
          for (let i = 0; i < edgePath.length; i++) {
            segments.push(edgePath[i]!.id);
            if (i < edgePath.length - 1) segments.push(components[i + 1]!);
          }
          routes.push({
            id: segments.join('/'), entry: entry.id, destination: lastSurface?.id ?? '',
            from: contract.title, purpose: contract.purpose,
            next: last.contract!.title, step: edgePath[edgePath.length - 1]!.title,
            components: [...components],
            titles: components.map(id => installed.find(c => c.id === id)!.contract!.title),
            edges: edgePath.map(edge => ({ ...edge })),
          });
        }
        if (components.length >= routing.maxRouteSteps) return;
        for (const edge of node.contract!.continuation?.destinations ?? []) {
          const target = installed.find(c => c.id === edge.component);
          const destination = target?.surface && registry.get(target.surface.id);
          if (!destination || !target?.contract || components.includes(target.id)) continue;
          walk(target,
            [...edgePath, { id: edge.id, from: node.id, to: target.id, title: edge.title, bindings: { ...edge.bindings } }],
            [...components, target.id]);
        }
      };
      walk(source, [], [source.id]);
    }
    if (!routes.length) return;
    const selection = z.strictObject({ route: z.string(), mode: z.enum(['start', 'describe']) });
    const request: CompletionRequest = {
      model,
      enableThinking: false,
      temperature: 0,
      max_tokens: routing.maxTokens,
      messages: jobMessages(routing.instruction + '\n' + JSON.stringify(routes), prompt),
      response_format: {
        type: 'json_schema',
        json_schema: {
          name: 'registered_journey',
          strict: true,
          schema: {
            type: 'object',
            properties: {
              route: { type: 'string', enum: ['none', ...routes.map(r => r.id)] },
              mode: { type: 'string', enum: ['start', 'describe'] },
            },
            required: ['route', 'mode'],
            additionalProperties: false,
          },
        },
      },
    };
    if (Buffer.byteLength(JSON.stringify(request)) > routing.maxRequestBytes) return;
    const reply = await client.complete(request, AbortSignal.timeout(routing.timeoutMs));
    const choice = reply.choices[0];
    if (choice?.finish_reason !== 'stop' || !choice.message.content) return;
    const decision = selection.parse(JSON.parse(choice.message.content));
    const route = routes.find(r => r.id === decision.route);
    return route ? { route, mode: decision.mode, tokens: reply.usage?.prompt_tokens } : undefined;
  }
  async function read(name: string, raw: unknown) {
    if (name !== contractTool.function.name || !catalogue)
      throw new Error('Component inspection is unavailable.');
    const { ids, section } = sectionInput.parse(raw);
    const all = await catalogue();
    // A surface ID is an accepted alias for its component, but the reply always
    // names the canonical component and the fields of that one section.
    const installed = all.components.filter(c=>c.availability.installed);
    const canonical = ids.map(
      (id) => installed.find((c) => c.id === id || c.id === registry.get(id)?.taskAdapter)?.id ?? id,
    );
    const components = projectComponents(installed, canonical, policy.sections[section]!);
    // Unknown IDs are named back to the caller instead of disappearing, so every
    // surface reports the same missing result for an equivalent request.
    const missingIds = canonical.filter((id) => !installed.some((c) => c.id === id));
    // `narrowed` is a hoisted declaration in this closure, so an over-budget read
    // is narrowed here rather than escaped to the caller.
    return narrowed({ section, components, ...(missingIds.length ? { missingIds } : {}) });
  }
  /** Narrow an over-budget section read instead of truncating it: each oversized
   * field first becomes a bounded summary of its declared shape, then the ID
   * batch is paged down. The caller always receives usable declared fields. */
  function narrowed(value: { section: string; components: Array<Record<string, unknown>>; missingIds?: string[] }) {
    const fits = (candidate: unknown) => Buffer.byteLength(JSON.stringify(candidate)) <= discoveryBudget;
    if (fits(value)) return value;
    const summarised = {
      ...value,
      narrowed: 'summary' as const,
      components: value.components.map((component) =>
        Object.fromEntries(
          Object.entries(component).map(([path, field]) => {
            const json = JSON.stringify(field) ?? 'null';
            if (Buffer.byteLength(json) <= policy.narrowing.summaryBytes) return [path, field];
            const declared = JSON.parse(json) as unknown;
            // Report the declared shape and count, never a silent prefix of it.
            return [
              path,
              Array.isArray(declared)
                ? { count: declared.length, summary: true, declaredFields: [...new Set(declared.flatMap((entry) => (entry && typeof entry === 'object' ? Object.keys(entry) : [])))] }
                : declared && typeof declared === 'object'
                  ? { count: Object.keys(declared).length, summary: true, declaredFields: Object.keys(declared) }
                  : { summary: true, declaredFields: [] },
            ];
          }),
        ),
      ),
    };
    if (fits(summarised)) return summarised;
    // Still too large: page the batch. One component per reply is always usable.
    for (let size = value.components.length - 1; size >= 1; size--) {
      const page = { ...value, narrowed: 'page' as const, components: value.components.slice(0, size), omittedIds: value.components.slice(size).map((c) => c.id) };
      if (fits(page)) return page;
    }
    return { ...value, narrowed: 'page' as const, components: value.components.slice(0, 1), omittedIds: value.components.slice(1).map((c) => c.id) };
  }
  /** Declared field paths for named sections, for a caller that already resolved
   * its component IDs. Unknown section names contribute nothing, so a request can
   * never widen past the declared policy. */
  function sectionPaths(sections: readonly string[]) {
    return [...new Set(sections.flatMap((section) => policy.sections[section] ?? []))];
  }
  return { prefix, revision, resolve, navigation, read, sectionPaths, journey };
}
