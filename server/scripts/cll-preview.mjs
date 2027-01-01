import { createJiti } from 'jiti';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';

// The offline command never opens an actor session or searches live inventory.
// Some legacy pipeline loaders resolve installed files relative to server/.
export async function fixturePreview(result, objective, context) {
  const cwd = process.cwd();
  try {
    process.chdir(fileURLToPath(new URL('../', import.meta.url)));
    const loader = createJiti(import.meta.url, { fsCache: false });
    const { compilePreview } = await loader.import('../src/cll/bridge.ts');
    const { createResolveSpine } = await loader.import('../src/resolve/ResolveSpine.ts');
    const pipeline = readFileSync('schema/registry/compile-pipelines/scientist-intent-compile.yaml');
    const compilerRevision = 'fixture-v1-' + createHash('sha256').update(pipeline).digest('hex');
    return await compilePreview(result, objective, {
      compilerRevision,
      current: async (pin) => pin.context === context.revision && pin.revision === result.revision,
      deps: {
        spine: createResolveSpine({}),
        searchLabwareByHint: async (hint) => {
          const record = context.references.get(hint);
          return record?.type === 'labware' ? [{ recordId: record.id, title: record.id }] : [];
        },
      },
    });
  } finally {
    process.chdir(cwd);
  }
}
