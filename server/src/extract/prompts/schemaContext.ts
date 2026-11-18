import type { SchemaRegistry } from '../../schema/SchemaRegistry.js';

/** Follow registered schema references for a prompt fragment. This renders
 * schema data; Ajv remains the only structural validation authority. */
export function schemaContext(registry: SchemaRegistry, roots: string[]) {
  const result: Array<{ ref: string; schema: unknown }> = [];
  const seen = new Set<string>();
  const visit = (ref: string) => {
    if (seen.has(ref)) return;
    seen.add(ref);
    const [id, pointer = ''] = ref.split('#');
    let node: unknown = registry.getById(id!)?.schema;
    if (!node) throw new Error(`Prompt schema is not registered: ${id}`);
    for (const part of pointer.split('/').slice(1)) {
      node = (node as Record<string, unknown>)[decodeURIComponent(part).replace(/~1/g, '/').replace(/~0/g, '~')];
      if (node === undefined) throw new Error(`Prompt schema pointer does not exist: ${ref}`);
    }
    result.push({ ref, schema: node });
    const walk = (value: unknown) => {
      if (!value || typeof value !== 'object') return;
      if (!Array.isArray(value) && typeof (value as Record<string, unknown>).$ref === 'string') visit(new URL((value as { $ref: string }).$ref, id).href);
      for (const child of Object.values(value)) walk(child);
    };
    walk(node);
  };
  for (const ref of roots) visit(ref);
  return result;
}
