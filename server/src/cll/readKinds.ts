// Shared by the CLI and the record reader. Only public catalogue schemas can supply names.
import { readFileSync } from 'node:fs';
import { parse } from 'yaml';
import { z } from 'zod';

const alias = z.string().regex(/^[a-z][a-z0-9_]*$/);
const model = z.record(
  alias,
  z.strictObject({
    table: alias,
    terms: z.array(z.string()),
    aliases: z.array(alias).default([]),
    linkAliases: z.record(z.string(), z.string()).default({}),
    jsonFields: z.array(z.string()).default([]),
    textFields: z.array(z.string()).default([]),
    links: z.record(z.string(), alias).default({}),
  }),
);
const load = (path: string) =>
  parse(readFileSync(new URL('../../../schema/' + path, import.meta.url), 'utf8'));
export const headers = { id: 'text', title: 'text', kind: 'text' } as const;

function publish() {
  const config = model.parse(load('language/read-kinds.yaml'));
  const types = load('language/catalog.yaml').types as Record<string, string>;
  const kinds = Object.entries(types).flatMap(([name, file]) => {
    const schema = load(file);
    const props = schema.properties ?? {};
    const kind = props.kind?.const ?? (props.kind?.enum?.length === 1 ? props.kind.enum[0] : undefined);
    if (typeof kind !== 'string' || kind === 'record') return [];
    const spec = config[name];
    const links = spec?.links ?? {};
    for (const field of Object.keys(links))
      if (props[field]?.type !== 'string') throw Error('Unknown scalar link ' + name + '.' + field);
    const linkAliases = spec?.linkAliases ?? {};
    for (const [field, source] of Object.entries(linkAliases))
      if (!Object.hasOwn(links, source) || Object.hasOwn(props, field))
        throw Error('Invalid link alias ' + name + '.' + field);
    const textFields = spec?.textFields ?? [];
    for (const field of textFields)
      if (props[field]?.type !== 'string' || Object.hasOwn(links, field))
        throw Error('Invalid text field ' + name + '.' + field);
    const jsonFields = spec?.jsonFields ?? [];
    for (const field of jsonFields)
      if (!Object.hasOwn(props, field)) throw Error('Unknown structured field ' + field);
    const statuses =
      props.status?.type === 'string' && Array.isArray(props.status.enum)
        ? (props.status.enum as string[])
        : undefined;
    const fields = {
      ...headers,
      ...(statuses ? { status: 'text' as const } : {}),
      ...Object.fromEntries(
        [...Object.keys(links), ...Object.keys(linkAliases), ...textFields, ...jsonFields].map((k) => [
          k,
          'text' as const,
        ]),
      ),
    };
    return [
      {
        name,
        kind,
        table: spec?.table ?? name,
        aliases: spec?.aliases ?? [],
        linkAliases,
        textFields,
        jsonFields,
        terms: spec?.terms ?? [],
        fieldMeanings: Object.fromEntries(
          [...textFields, ...jsonFields].flatMap((field) => {
            const description = props[field]?.description;
            return typeof description === 'string' ? [[field, description.trim()]] : [];
          }),
        ),
        meaning: String(schema.description ?? schema.title ?? '').trim(),
        fields,
        statuses,
        links,
      },
    ];
  });
  for (const name of Object.keys(config))
    if (!kinds.some((k) => k.name === name)) throw Error('Unpublished read kind ' + name);
  for (const k of kinds) {
    for (const to of Object.values(k.links))
      if (!kinds.some((t) => t.name === to)) throw Error('Unknown link target ' + to);
  }
  // List explicitly configured vocabulary first when a host has a small row budget.
  return kinds.sort((a, b) => Number(!!config[b.name]) - Number(!!config[a.name]));
}
let publication: ReturnType<typeof publish> | undefined;
export function readKinds() {
  return (publication ??= publish());
}
export function lookupKind(name: string) {
  return readKinds().find((k) => [k.name, k.table, k.kind, ...k.aliases].includes(name));
}
export function describeKind(name: string) {
  const k = lookupKind(name);
  if (!k) return;
  return {
    ...k,
    relationships: readKinds().flatMap((from) =>
      Object.entries(from.links).flatMap(([field, to]) =>
        from === k || to === k.name
          ? [
              {
                from: from.table,
                field: Object.keys(from.linkAliases).find((a) => from.linkAliases[a] === field) ?? field,
                to: lookupKind(to)!.table,
                key: 'id',
              },
            ]
          : [],
      ),
    ),
  };
}
