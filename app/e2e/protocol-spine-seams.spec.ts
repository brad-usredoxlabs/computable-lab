import { expect, test } from '@playwright/test'
import { execFileSync } from 'node:child_process'
import { dirname, join, resolve } from 'node:path'
import { rmSync, existsSync, writeFileSync, chmodSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

const HERE = dirname(fileURLToPath(import.meta.url))
const ROOT = resolve(HERE, '../..')
/** Protocol spine seams in the browser (M2/M3 of Protocols Plan 1).
 *
 * Walks the four app-side seams against the task-scoped private stack
 * (backend :3221, frontend :5221 — scripts/protocol-spine-seams-private-stack.sh):
 *
 *  1. the legacy Protocols (IDE/Builder) entry is gone from the primary nav,
 *     while the `/protocols` deep-link stays wired (redirect, never a dead 404);
 *  2. the run rail badges each step's realization state — Executable (bound) /
 *     Executable (unbound) / Documentation-only — read from the real step
 *     records the harness seeded (a pinned event-graph, a declared
 *     documentation-only step, and a step with neither);
 *  3. the one-click "Bind step graph" action is offered only for the
 *     executable-unbound step and, when clicked, focuses the step and
 *     dispatches 'cl:protocol-step-bind' — the contract the existing
 *     pinning surface listens for (no second writer);
 *  4. pinning the step through the existing native PATCH path flips its badge
 *     to Executable (bound) and retires the bind action.
 *
 * Zero mocks: real records through the real embedded-git store, real UI.
 */
const STACK = resolve(ROOT, 'scripts/protocol-spine-seams-private-stack.sh')
const DATA_DIR_ROOT = '/home/brad/.local/state/computable-lab-protocol-spine-seams/data'
const DATA_ROOT = DATA_DIR_ROOT + '/worktrees/protocol-spine-seams'
// One-command review launcher (gitignored .run/ tree, golden-lifecycle convention):
// the check run itself must leave NO owned detached descendants (the workflow
// runner treats still-active ones as a process-tree cleanup failure), so the
// stack is stopped at the end of the run and reviewers bring it back with this.
const LAUNCHER = resolve(ROOT, '.run/protocol-spine-seams/launch-review-stack.sh')
writeFileSync(LAUNCHER, '#!/usr/bin/env bash\n# Bring the protocol-spine-seams private review stack up (backend :3221, frontend :5221).\n# Stop it again with: scripts/protocol-spine-seams-private-stack.sh stop\nset -uo pipefail\ncd "$(dirname "$0")/../.." && exec bash scripts/protocol-spine-seams-private-stack.sh start\n', { mode: 0o700 })
chmodSync(LAUNCHER, 0o700)
console.log('review stack launcher: ' + LAUNCHER + ' — the stack is stopped after this run; run the launcher (or scripts/protocol-spine-seams-private-stack.sh start) to review at http://127.0.0.1:5221')
const tsx = () => {
    for (const candidate of [process.env.PROTOCOL_SPINE_TSX, '/home/brad/.local/state/computable-5174/tools/node_modules/tsx/dist/cli.mjs', join(process.cwd(), 'node_modules/tsx/dist/cli.mjs')])
        if (candidate && existsSync(candidate)) return candidate
    throw new Error('tsx runtime not found for the protocol-spine-seams seed')
}
const run = (script: string, ...args: string[]) => {
    // stdio:'ignore' so detached grandchildren can never hold the test's pipes.
    try { execFileSync('bash', [script, ...args], { stdio: 'ignore', timeout: 300000 }) } catch (error) {
        if (args[0] === 'stop') return // best effort; ports are killed explicitly anyway
        throw error
    }
}

test('protocol spine seams: hidden legacy nav, rail status badges, bind gesture and pinned flip', async ({ browser, request, baseURL }) => {
    test.setTimeout(420000)
    const suffix = Date.now().toString(36).toUpperCase()
    // Stop any previous instance FIRST, then seed a clean task-scoped slate:
    // repeated runs otherwise accumulate records until the startup index
    // rebuild outlives the stack script's readiness wait.
    run(STACK, 'stop')
    rmSync(DATA_DIR_ROOT, { recursive: true, force: true })
    const seed = JSON.parse(execFileSync(process.execPath, [tsx(), join(HERE, 'fixtures/seed-protocol-spine-seams.mts'), JSON.stringify({ root: DATA_ROOT, suffix })], { encoding: 'utf8', timeout: 180000, cwd: ROOT }).trim().split('\n').at(-1)!)
    const { actor, runId, protocolId, graphId } = seed as { actor: string; runId: string; protocolId: string; graphId: string }
    const headers = { 'x-user-id': actor }
    run(STACK, 'start')
    await expect.poll(async () => { try { return (await request.get(baseURL! + '/')).status() } catch { return 0 } }, { timeout: 180000 }).toBe(200)

    const context = await browser.newContext({ baseURL, extraHTTPHeaders: headers, viewport: { width: 1440, height: 1000 } })
    await context.addInitScript(id => { localStorage.setItem('cl.currentUserId', id) }, actor)
    // Observe the bind contract in the real browser: the rail dispatches
    // 'cl:protocol-step-bind'; the existing pinning surface is its listener.
    await context.addInitScript(() => {
        const w = window as unknown as { __seamEvents?: Array<Record<string, unknown>> }
        w.__seamEvents = []
        window.addEventListener('cl:protocol-step-bind', event => {
            w.__seamEvents?.push(((event as CustomEvent).detail ?? null) as Record<string, unknown>)
        })
    })
    const page = await context.newPage()
    const consoleErrors: string[] = []
    page.on('console', message => { if (message.type() === 'error') consoleErrors.push(message.text()) })
    page.on('pageerror', error => consoleErrors.push(String(error)))

    try {
        // 1. The legacy Protocols entry is not advertised anywhere: the
        //    workspace nav (GlobalNavbar) names no Protocols destination and
        //    no rendered link points at the legacy /protocols route. (The
        //    NavLinks component contract itself is covered by the unit suite,
        //    ProtocolSpineSeams.test.tsx.)
        await page.goto('/literature')
        await expect(page.getByTestId('global-navbar')).toBeVisible({ timeout: 60000 })
        await expect(page.getByTestId('global-navbar').getByRole('link', { name: /protocol/i })).toHaveCount(0)
        await expect(page.locator('a[href="/protocols"]')).toHaveCount(0)

        // 2. The /protocols deep-link stays wired: it redirects to the Welcome
        //    screen (the route is alive for one deprecation window) — never a
        //    dead 404, and the IDE facet is no longer the landing. Checked
        //    BEFORE the run visit: once the run workspace pushes its session
        //    route, session-sync adopts that route on boot (product behavior,
        //    not a seam regression) — the redirect itself must be verified on
        //    a clean session.
        await page.goto('/protocols')
        // The legacy route redirects to the app home ('/' → HomeRedirect →
        // '/splash' on a clean session): alive, never a dead 404.
        await expect.poll(() => new URL(page.url()).pathname, { timeout: 30000 }).toMatch(/^\/$|^\/splash$/)

        // 3. The run workspace rail is the canonical protocol surface.
        await page.goto('/runs/' + runId)
        await expect(page.getByTestId('protocol-nav')).toBeVisible({ timeout: 90000 })

        // 4. The rail badges each step's realization state, straight from the
        //    seeded step records: declared documentation-only, pinned graph,
        //    and neither.
        await expect(page.getByTestId('protocol-nav-list')).toBeVisible({ timeout: 60000 })
        await expect(page.getByTestId('protocol-nav-status-step-doc')).toHaveText('Documentation-only')
        await expect(page.getByTestId('protocol-nav-status-step-bound')).toHaveText('Executable (bound)')
        await expect(page.getByTestId('protocol-nav-status-step-free')).toHaveText('Executable (unbound)')

        // 5. Bind gesture: only the executable-unbound step offers it;
        //    clicking focuses the step and dispatches the bind contract.
        await expect(page.getByTestId('protocol-nav-bind-step-doc')).toHaveCount(0)
        await expect(page.getByTestId('protocol-nav-bind-step-bound')).toHaveCount(0)
        await expect(page.getByTestId('protocol-nav-bind-step-free')).toBeVisible()
        await page.getByTestId('protocol-nav-bind-step-free').click()
        await expect.poll(() => page.evaluate(() => (window as unknown as { __seamEvents?: unknown }).__seamEvents)).toEqual([{ runId, protocolId, stepId: 'step-free' }])

        // 6. Pin the unbound step through the EXISTING native write path (the
        //    same PATCH the investigation panel's picker commits) and watch
        //    the rail flip the badge — the seam's payoff.
        const pinned = await request.patch(`/api/protocols/${protocolId}/steps/step-free`, { headers, data: { subGraphRef: { kind: 'record', type: 'event-graph', id: graphId } } })
        expect(pinned.ok(), await pinned.text()).toBe(true)
        await page.goto('/runs/' + runId)
        await expect(page.getByTestId('protocol-nav-status-step-free')).toHaveText('Executable (bound)', { timeout: 60000 })
        await expect(page.getByTestId('protocol-nav-bind-step-free')).toHaveCount(0)

        // The seams are quiet seams: no console errors across the whole walk.
        expect(consoleErrors, consoleErrors.join('\n')).toEqual([])
    } finally {
        await context.close()
        // Stop the private stack so the check command leaves no owned detached
        // descendants for the workflow runner's process-tree cleanup. Reviewers
        // restart it with the launcher written above.
        run(STACK, 'stop')
    }
})