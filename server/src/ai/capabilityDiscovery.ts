import { readFileSync } from 'node:fs';
import { parse } from 'yaml';
import { z } from 'zod';
import type { ComponentCatalogue } from '../agent-runtime/ComponentCatalogue.js';
import { isIntendedUse, projectUse } from '../agent-runtime/ScientificIntent.js';
import { documentEvidence } from './DocumentEvidence.js';
import type { EditorContext, ToolDefinition } from './types.js';

const text = z.string().trim().min(1).max(300);
const definition = z.strictObject({
  id: text,
  title: text,
  terms: z.array(text).min(1),
  input: text,
  output: text,
  permission: text,
  presentation: text,
  guidance: text,
  requires: z.enum(['project', 'preview', 'intent', 'components', 'notes']),
  goals: z.array(text.refine(isIntendedUse)).min(1).optional(),
  secondary: z.boolean().optional(),
  intent: text.optional(),
  tool: text.optional(),
});
const policy = z
  .strictObject({
    version: z.literal(1),
    hintBytes: z.number().int().positive().max(2048),
    componentTerms: z.record(z.string(), z.array(text)),
    entries: z.array(definition).min(1),
  })
  .parse(
    parse(
      readFileSync(new URL('../../../config/agent/conversation-capabilities.yaml', import.meta.url), 'utf8'),
    ),
  );
if (new Set(policy.entries.map((e) => e.id)).size !== policy.entries.length)
  throw new Error('Duplicate conversation capability');

const normalize = (s: string) =>
  s
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
type Entry = Omit<z.infer<typeof definition>, 'requires'>;
type Options = {
  context: EditorContext;
  tools: readonly ToolDefinition[];
  allowed: readonly string[];
  catalogue?: () => Promise<ComponentCatalogue>;
  limit: number;
};

// The actual tool menu and server-only project context bound what can be
// suggested. The model supplies a search string or IDs, never permissions.
export function capabilityDiscovery({ context, tools, allowed, catalogue, limit }: Options) {
  const project = context[projectUse];
  const properties = tools.find((t) => t.function.name === 'agent_intent')?.function.parameters.properties;
  const intents = (properties as { intent?: { enum?: string[] } } | undefined)?.intent?.enum ?? [];
  const componentsAllowed = !!catalogue && allowed.includes('component_catalogue');
  const entries: Entry[] = policy.entries
    .filter((entry) => {
      if (entry.intent && !intents.includes(entry.intent)) return false;
      if (entry.tool && !allowed.includes(entry.tool)) return false;
      if (entry.goals && project?.current && !entry.goals.includes(project.current.intendedUse)) return false;
      switch (entry.requires) {
        case 'project':
          return !!project?.projectId;
        case 'preview':
          return !!project?.preview;
        case 'notes':
          return !!context.recordFacets?.some((f) => f.facet === 'experimentalNotes');
        case 'intent':
          return !!entry.intent;
        case 'components':
          return componentsAllowed;
      }
    })
    .map(({ requires: _, ...entry }) => entry);

  // Read the installed contracts at most once per turn. Never cache an
  // actor's effective menu or infer readiness from installation.
  let snapshot: Promise<Entry[] | null> | undefined;
  async function installed(): Promise<Entry[]> {
    if (!componentsAllowed || !catalogue) return [];
    const { components } = await catalogue();
    return components.flatMap((c): Entry[] => {
      const spec = c.contract;
      if (!c.availability.installed || !spec || !c.surface) return [];
      return [
        {
          id: c.id,
          title: spec.title,
          terms: [c.id, spec.title, ...(policy.componentTerms[c.id] ?? []), ...spec.useWhen],
          input: Object.keys(spec.inputs ?? {}).join(', ') || 'See inputs',
          output: c.resultType ?? Object.keys(c.outputs ?? {}).join(', '),
          permission: 'Installation only. Check prerequisites and live readiness with the controller.',
          presentation: c.surface.id,
          tool: 'component_catalogue',
          guidance: spec.purpose,
        },
      ];
    });
  }
  async function search(input: { query: string } | { ids: string[] }) {
    snapshot ??= installed().catch(() => null);
    const components = await snapshot;
    const all = [
      ...entries.filter((e) => components?.length || e.tool !== 'component_catalogue'),
      ...(components ?? []),
    ];
    const ids = 'ids' in input ? [...new Set(input.ids)] : undefined;
    const q = 'query' in input ? normalize(input.query) : '';
    const words = new Set(q.split(' ').filter((w) => w.length > 3));
    const ranked = all
      .map((entry) => {
        const id = normalize(entry.id);
        let score = ids ? (ids.includes(entry.id) ? ids.length - ids.indexOf(entry.id) : 0) : 0;
        if (!ids && q) {
          if (q === id || q === normalize(entry.title)) score = 1000;
          for (const phrase of entry.terms.map(normalize)) {
            if (phrase && (' ' + q + ' ').includes(' ' + phrase + ' '))
              score += 10 * phrase.split(' ').length ** 2;
          }
          for (const token of new Set(normalize(entry.title + ' ' + entry.id).split(' ')))
            if (words.has(token) && !['with', 'from', 'into', 'that', 'your'].includes(token)) score++;
          if (entry.secondary && score < 1000) score /= 10;
        }
        return { entry, score };
      })
      .filter((r) => r.score > 0)
      .sort((a, b) => b.score - a.score || a.entry.id.localeCompare(b.entry.id));
    const matches = ranked.slice(0, limit).map(({ entry: { terms: _, secondary: __, ...entry } }) => entry);
    return {
      executionAuthorized: false,
      ...(components === null ? { componentStatus: 'unavailable' } : {}),
      matches,
      ...(ids ? { missingIds: ids.filter((id) => !matches.some((m) => m.id === id)) } : {}),
    };
  }
  async function hints(prompt: string) {
    const { matches } = await search({ query: prompt.slice(0, 4000) });
    const header = 'Relevant capabilities (read-only discovery)';
    const hints: string[] = [header];
    const evidence = context[documentEvidence];
    const library = entries.find((e) => e.id === 'library-search');
    function append(line: string) {
      if (Buffer.byteLength([...hints, line].join('\n')) <= policy.hintBytes) hints.push(line);
    }
    if (library && evidence)
      append(
        library.id +
          ' | Saved library search ' +
          evidence.status +
          ' (' +
          evidence.documents.length +
          ' documents). ' +
          library.guidance,
      );
    for (const m of matches) {
      if (evidence && m.id === library?.id) continue;
      const line = [m.id, m.intent ?? m.tool, m.guidance].filter(Boolean).join(' | ');
      append(line);
    }
    return hints.length > 1 ? hints.join('\n') : '';
  }
  return { search, hints };
}
