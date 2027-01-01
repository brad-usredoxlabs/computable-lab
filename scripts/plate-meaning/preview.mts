/**
 * Start a throwaway real app for the plate-meaning browser regression.
 * Run: npx tsx scripts/plate-meaning/preview.mts
 * Then: node scripts/plate-meaning/verify.mjs <root printed below>
 * Stop this process and resume the same fixture with:
 *   npx tsx scripts/plate-meaning/preview.mts --resume <root>
 *   node scripts/plate-meaning/verify.mjs <root> --replay
 * Only fixture data under /tmp is written. Ports are selected by the existing
 * harness, which refuses all lane ports. No AI or instrument job is invoked.
 */
import { mkdir, writeFile, readFile, mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve, relative } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createRequire } from 'node:module';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { initializeApp, createServer } from '../../server/src/server.js';
import { materializeRunDirs, pickFreePorts } from '../trunk-journeys/lib/stack.js';
const appRequire = createRequire(new URL('../../app/package.json', import.meta.url));
const { createServer: createViteServer } = await import(pathToFileURL(join(dirname(appRequire.resolve('vite/package.json')), 'dist/node/index.js')).href);

const worktree = fileURLToPath(new URL('../../', import.meta.url));
const resume = process.argv[2] === '--resume';
const root = resume ? resolve(process.argv[3] ?? '') : await mkdtemp(join(tmpdir(), 'cl-plate-meaning-'));
if (relative(tmpdir(), root).startsWith('..') || !root.split('/').pop()?.startsWith('cl-plate-meaning-')) throw new Error('Only this harness’s temporary fixtures may be resumed.');
if (resume && JSON.parse(await readFile(root + '/fixture.json', 'utf8')).type !== 'plate-meaning-browser') throw new Error('Not a plate-meaning fixture.');
const ports = await pickFreePorts([3396, 3397, 3398], [5396, 5397, 5398]);
const dirs = { runRoot: root, dataDir: root + '/data', workspacesDir: root + '/workspaces', mountDir: root + '/storage', configPath: root + '/config.yaml' };
await materializeRunDirs(dirs, ports);
process.env.CONFIG_PATH = dirs.configPath;
process.env.VITE_API_PROXY = `http://127.0.0.1:${ports.backend}`;
process.env.VITE_API_BASE_URL = '/api';
const ctx = await initializeApp(worktree, { port: ports.backend, host: '127.0.0.1' });
const backend = await createServer(ctx, { port: ports.backend, host: '127.0.0.1' });
await backend.listen({ port: ports.backend, host: '127.0.0.1' });
const api = `http://127.0.0.1:${ports.backend}/api`;
let token = '';
async function request(path: string, body?: unknown) {
  const response = await fetch(api + path, { method: body ? 'POST' : 'GET', headers: {
    'content-type': 'application/json', ...(token ? { 'x-cl-session': token } : {}),
  }, ...(body ? { body: JSON.stringify(body) } : {}) });
  const json = await response.json();
  if (!response.ok) throw new Error(`${path}: ${response.status} ${JSON.stringify(json)}`);
  return json as any;
}
const actor = { displayName: 'Knowledge browser verification', username: 'knowledge-browser', email: 'knowledge-browser@example.invalid', password: 'temporary-local-verification-2026!' };
if (!resume) await request('/users', actor);
const session = await request('/auth/login', { username: actor.username, password: actor.password });
token = session.token;
const BASE = 'https://computable-lab.com/schema/computable-lab/';
const ref = (id: string, type: string, label?: string) => ({ kind: 'record', id, type, ...(label ? { label } : {}) });
const plate = { labwareId: 'PLATE-KNOWLEDGE', labwareType: 'plate_96', name: 'Knowledge verification plate',
  addressing: { type: 'grid', rows: 8, columns: 12, rowLabels: ['A','B','C','D','E','F','G','H'], columnLabels: Array.from({length:12}, (_,i)=>String(i+1)) },
  geometry: { maxVolume_uL: 200, minVolume_uL: 20 } };
const records = [
  ['run', { kind: 'run', recordId: 'RUN-KNOWLEDGE', title: 'Knowledge verification', status: 'planned', methodEventGraphId: 'EVG-KNOWLEDGE', methodPlatform: 'manual', methodVariantId: 'manual_freeform', methodVocabId: 'liquid-handling/v1' }],
  ['event-graph', { kind: 'event-graph', id: 'EVG-KNOWLEDGE', name: 'Knowledge verification', runId: 'RUN-KNOWLEDGE', events: [], labwares: [plate],
    editorLayout: { surface: 'event-editor/v1', placements: [{ placementId: 'pl-knowledge', labwareId: plate.labwareId, location: { kind: 'lawn', xMm: 30, yMm: 30 }, orientation: 'portrait' }] } }],
  ['well-group', { kind: 'well-group', id: 'WG-KNOWLEDGE', name: 'Treatment group', source_ref: ref(plate.labwareId,'labware'), well_ids: ['A1','A2','A3'] }],
  ...[
    ['MCTX-KNOWLEDGE-ROS','ROS','RDEF-PLATE-FAR_RED-ROS','Far red'],
    ['MCTX-KNOWLEDGE-MORPH','Mitochondrial morphology','RDEF-MORPH-TRITC','TRITC'],
  ].map(([id,name,readout,channel])=>['measurement-context',{ kind:'measurement-context',id,name,source_ref:ref(plate.labwareId,'labware'),equipment_ref:ref('EQP-PLATE-READER','equipment'),readout_def_refs:[ref(readout!,'readout-definition',channel)] }]),
];
if (!resume) for (const [kind, payload] of records) await request('/records', { schemaId: BASE + kind + '.schema.yaml', payload });
const vite = await createViteServer({ root: worktree + '/app', cacheDir: root + '/vite-cache', server: { host: '127.0.0.1', port: ports.frontend, strictPort: true } });
await vite.listen();
await writeFile(root + '/session.json', JSON.stringify({ token, userId: session.userId, ports }), { mode: 0o600 });
await mkdir(root + '/evidence', { recursive: true });
const changed = execFileSync('git', ['ls-files', '--modified', '--others', '--exclude-standard'], { cwd: worktree, encoding: 'utf8' }).trim().split('\n').filter(Boolean);
const files = Object.fromEntries(await Promise.all(changed.map(async path => [path, createHash('sha256').update(await readFile(join(worktree, path))).digest('hex')])));
await writeFile(root + '/fixture.json', JSON.stringify({ type: 'plate-meaning-browser', worktree, head: execFileSync('git', ['rev-parse', 'HEAD'], { cwd: worktree, encoding: 'utf8' }).trim(), files }, null, 2));
console.log('KNOWLEDGE_PREVIEW_READY ' + JSON.stringify({ root, ports, url: `http://127.0.0.1:${ports.frontend}/runs/RUN-KNOWLEDGE` }));
for (const signal of ['SIGTERM','SIGINT']) process.on(signal, async () => { await vite.close(); await backend.close(); process.exit(0); });
