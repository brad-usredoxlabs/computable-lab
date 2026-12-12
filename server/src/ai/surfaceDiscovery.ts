import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { parse } from 'yaml';
import { z } from 'zod';
import type { ComponentCatalogue } from '../agent-runtime/ComponentCatalogue.js';
import type { SurfacesRegistry, SurfaceSpec } from '../surfaces/surfaces.js';
import type { CompletionRequest, InferenceClient, ToolDefinition } from './types.js';

const positive = z.number().int().positive();
const strings = z.array(z.string().min(1)).min(1);
export const discoveryPolicy = z
  .strictObject({
    enabled: z.boolean(),
    batchSize: positive,
    resultBytes: positive,
    readRounds: positive,
    historyDecisions: positive,
    historyTokens: positive,
    instructions: z.string().min(1),
    surfaceTool: z.string().min(1),
    componentTool: z.string().min(1),
    sections: z.record(z.string(), strings),
    navigationPrefixes: strings,
    scopeSuffixes: strings,
    journeyLookup: z.strictObject({
      origins: strings,
      connectors: strings,
      maxPromptChars: positive,
      maxRequestBytes: positive,
      timeoutMs: positive,
      maxTokens: positive,
      instruction: z.string().min(1),
    }),
  })
  .parse(
    parse(readFileSync(new URL('../../../config/agent/surface-discovery.yaml', import.meta.url), 'utf8')),
  );

const policy = discoveryPolicy;
const names = z.array(z.string().min(1).max(160)).min(1).max(policy.batchSize);
const queryInput = z.union([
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
export const discoveryTools = [lookupTool, contractTool];
export function withDiscoveryIntent(terminal: ToolDefinition): ToolDefinition {
  const def = structuredClone(terminal);
  const fields = def.function.parameters.properties as Record<string, Record<string, unknown>>;
  fields.intent = { ...fields.intent, enum: [...(fields.intent!.enum as string[]), 'discover'] };
  fields.discovery = {
    type: 'object',
    properties: {
      tool: { type: 'string', enum: discoveryTools.map((t) => t.function.name) },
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
const hash = (v: unknown) => createHash('sha256').update(JSON.stringify(v)).digest('hex').slice(0, 16);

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
    Buffer.byteLength(JSON.stringify(value)) > policy.resultBytes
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
export function boundedDiscovery(value: unknown): string {
  const json = JSON.stringify(value) ?? 'null';
  return Buffer.byteLength(json) <= policy.resultBytes
    ? json
    : JSON.stringify({
        error: 'Inspection exceeds the response budget. Request a narrower section or fewer IDs.',
      });
}
function match(s: SurfaceSpec, query: string) {
  const q = normalize(query);
  if (!q) return;
  if ([s.path, ...(s.paths ?? [])].includes(query)) return { score: 110, reason: 'path' };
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
    objectTypes: s.objectTypes,
    selectableKinds: s.selectableKinds,
    params: s.params ?? {},
    navigationReview: s.navigationReview,
    scopedSurface: s.scopedSurface,
    component: s.taskAdapter,
  };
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
    return { candidates, decision, ...(missingIds.length ? { missingIds } : {}) };
  }
  function navigation(prompt: string, previous?: SurfaceDecision) {
    const text = prompt
      .trim()
      .replace(/[.!?]+$/, '')
      .trim()
      .toLowerCase()
      .replace(/^please\s+/, '');
    const start = policy.navigationPrefixes.find((p) => text.startsWith(p + ' '));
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
    return result;
  }
  async function journey(prompt: string, origin: string, model: string, client: InferenceClient) {
    const routing = policy.journeyLookup;
    if (!catalogue || !routing.origins.includes(origin) || prompt.length > routing.maxPromptChars) return;
    const words = ' ' + normalize(prompt) + ' ';
    if (!routing.connectors.some(c => words.includes(' ' + c + ' '))) return;
    // Only advertise registered transitions with installed endpoints and a standalone chat entry.
    // Selection cannot bind records or authorize the downstream operation.
    const installed = (await catalogue()).components.filter(c => c.availability.installed && c.surface && c.contract);
    const routes = installed.flatMap(source => {
      const contract = source.contract!;
      const entry = registry.get(source.surface!.id);
      if (contract.chatEntry !== 'compiled-surface' || !entry || entry.navigationReview || Object.keys(entry.params ?? {}).length ||
          contract.continuation?.entry.requiredInputs.length) return [];
      return (contract.continuation?.destinations ?? []).flatMap(edge => {
        const target = installed.find(c => c.id === edge.component);
        const destination = target?.surface && registry.get(target.surface.id);
        if (!destination || !target?.contract) return [];
        return [{
          id: source.id + '/' + edge.id, entry: entry.id, destination: destination.id,
          from: contract.title, purpose: contract.purpose, next: target.contract.title, step: edge.title,
        }];
      });
    });
    if (!routes.length) return;
    const selection = z.strictObject({ route: z.string(), mode: z.enum(['start', 'describe']) });
    const request: CompletionRequest = {
      model,
      enableThinking: false,
      temperature: 0,
      max_tokens: routing.maxTokens,
      messages: [
        { role: 'system', content: routing.instruction + '\n' + JSON.stringify(routes) },
        { role: 'user', content: prompt },
      ],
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
    const components = ids.map((id) => {
      const c = all.components.find((c) => c.id === id || c.id === registry.get(id)?.taskAdapter);
      if (!c) return { id, error: 'No registered component.' };
      const fields = Object.fromEntries(
        policy.sections[section]!.map((path) => [
          path,
          path
            .split('.')
            .reduce<unknown>(
              (obj, key) =>
                obj && typeof obj === 'object' ? (obj as Record<string, unknown>)[key] : undefined,
              c,
            ),
        ]),
      );
      return { ...fields, id: c.id, revision: hash(fields) };
    });
    return { section, components };
  }
  return { prefix, revision, resolve, navigation, read, journey };
}
