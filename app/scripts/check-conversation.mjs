import { spawn } from 'node:child_process'
import { access } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createServer } from 'vite'

const app = fileURLToPath(new URL('../', import.meta.url))
const server = join(app, '../server')

async function run(cwd, pkg, cli, args, env = {}) {
  const resolve = createRequire(join(cwd, 'package.json')).resolve
  const executable = join(dirname(resolve(pkg + '/package.json')), cli)
  await new Promise((done, fail) => {
    const child = spawn(process.execPath, [executable, ...args], {
      cwd, stdio: 'inherit', env: { ...process.env, ...env },
    })
    child.on('error', fail)
    child.on('exit', (code, signal) => {
      if (code === 0) done()
      else fail(new Error(pkg + ' failed in ' + cwd + ' (' + (signal ?? code) + ')'))
    })
  })
}

async function tests(cwd, files) {
  // Vitest accepts partial matches and otherwise silently ignores a missing file.
  await Promise.all(files.map(file => access(join(cwd, file))))
  await run(cwd, 'vitest', 'vitest.mjs', [
    'run', '--testTimeout=90000', '--minWorkers=1', '--maxWorkers=2', ...files,
  ])
}

await tests(server, [
  'src/ai/AgentOrchestrator.shorthandChat.test.ts',
  'src/ai/capabilityDiscovery.test.ts',
  'src/retrieval/ManualUpload.test.ts',
  'src/agent-runtime/ChatTaskService.test.ts',
  'src/agent-runtime/CompositionService.test.ts',
])
await tests(app, [
  'src/agent/AgentTaskProvider.test.tsx',
  'src/agent/AgentTaskBridge.test.tsx',
  'src/agent/SurfaceChatSession.test.tsx',
  'src/event-editor/projects/DraftLayout.test.tsx',
  'src/shared/hooks/useAiChat.taskDelivery.test.tsx',
])

// Serve this checkout on loopback. The browser fixture intercepts all API requests.
process.chdir(app)
const vite = await createServer({ root: app, cacheDir: 'node_modules/.vite-conversation', server: { host: '127.0.0.1', port: 0, open: false } })
try {
  await vite.listen()
  const base = vite.resolvedUrls.local[0]
  if (!base) throw new Error('No local Vite URL')
  await run(app, '@playwright/test', 'cli.js', [
    'test', 'e2e/conversation-draft.spec.ts', '--project=chromium', '--timeout=60000',
    '--output=test-results/conversation',
  ], { PLAYWRIGHT_BASE_URL: base })
} finally {
  await vite.close()
}
