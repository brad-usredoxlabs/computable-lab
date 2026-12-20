/**
 * bootstrapAdmin — CLI escape hatch for the local admin credential.
 *
 * `npm run bootstrap-admin -w server`
 *
 * Writes the admin password verifier directly into the CredentialStore and
 * revokes ALL sessions, resolving to a first-run state where the admin can
 * log in (or re-set its own password via the self-closing bootstrap window).
 *
 * Posture: this requires an interactive TTY on the machine that owns the
 * dataDir. Filesystem access to dataDir/auth is game-over-anyway (the
 * verifier files live there in plaintext-scrypt form), so this is not a new
 * hole — it just gives the operator a supported way to (re)claim the admin.
 *
 * The core (write verifier + clear sessions) is a plain function over
 * (credentialStore, sessionStore, password) so it is unit-testable WITHOUT
 * TTY mocking. The TTY guard and the prompt live in main() only.
 */
import { existsSync } from 'node:fs'
import { createInterface } from 'node:readline'
import { homedir } from 'node:os'
import { isAbsolute, join, resolve } from 'node:path'
import { CredentialStore, hashPassword } from '../security/CredentialStore.js'
import { SessionStore } from '../security/SessionStore.js'
import { LOCAL_ADMIN_USER_ID } from '../security/LocalIdentityService.js'
import { loadConfig } from '../config/loader.js'
import { DEFAULT_CONFIG as DEFAULT_APP_CONFIG } from '../config/types.js'

/**
 * Core escape-hatch operation: set the admin verifier and revoke every
 * session. Deliberately plain (no TTY, no prompt) so a unit test can call it
 * directly over real CredentialStore + SessionStore instances.
 */
export async function bootstrapAdminCredential(
  credentialStore: CredentialStore,
  sessionStore: SessionStore,
  password: string,
): Promise<void> {
  await credentialStore.setVerifier(LOCAL_ADMIN_USER_ID, hashPassword(password))
  await sessionStore.clear()
}

/** Resolve the auth dir exactly the way server.ts does (same config search). */
export async function resolveAuthDir(basePath: string): Promise<string> {
  function findConfigPath(base: string): string {
    if (process.env.CONFIG_PATH) return process.env.CONFIG_PATH
    const direct = resolve(base, 'config.yaml')
    if (existsSync(direct)) return direct
    const parent = resolve(base, '..', 'config.yaml')
    if (existsSync(parent)) return parent
    return direct
  }

  function expandHomePath(path: string): string {
    if (path === '~') return homedir()
    if (path.startsWith('~/')) return join(homedir(), path.slice(2))
    return path
  }

  function resolveConfiguredPath(base: string, path: string): string {
    const expanded = expandHomePath(path)
    return isAbsolute(expanded) ? expanded : resolve(base, expanded)
  }

  let appConfig: typeof DEFAULT_APP_CONFIG
  try {
    appConfig = await loadConfig({ configPath: findConfigPath(basePath) })
  } catch {
    appConfig = { ...DEFAULT_APP_CONFIG }
  }

  const dataDir = resolveConfiguredPath(basePath, appConfig?.server?.dataDir ?? '~/.computable-lab')
  return join(dataDir, 'auth')
}

function promptPassword(): Promise<string> {
  const rl = createInterface({ input: process.stdin, output: process.stdout })
  return new Promise((resolvePromise) => {
    rl.question('New password for the local admin (min 8 chars, hidden in a real TTY prompt): ', (answer) => {
      rl.close()
      resolvePromise(answer.trim())
    })
  })
}

async function main(): Promise<void> {
  if (!process.stdin.isTTY) {
    console.error('bootstrap-admin refuses to run without an interactive terminal (stdin is not a TTY).')
    process.exitCode = 1
    return
  }

  const basePath = process.env.APP_BASE_PATH || process.cwd()
  const authDir = await resolveAuthDir(basePath)
  console.log(`Bootstrapping local admin credential in: ${authDir}`)

  const password = await promptPassword()
  if (password.length < 8) {
    console.error('Password too short (min 8 chars). Aborting.')
    process.exitCode = 1
    return
  }

  const credentialStore = new CredentialStore(authDir)
  const sessionStore = new SessionStore(authDir)
  await bootstrapAdminCredential(credentialStore, sessionStore, password)

  console.log(`Admin credential written. All sessions revoked. The x-user-id: ${LOCAL_ADMIN_USER_ID} header window is now closed — log in instead.`)
}

/* Run main() only when invoked as the CLI entrypoint, never when imported by
   a unit test. tsx/node both surface the script path in process.argv[1]. */
const entry = process.argv[1] ? resolve(process.argv[1]) : ''
if (/bootstrapAdmin\.[cm]?[jt]sx?$/.test(entry)) {
  main().catch((err) => {
    console.error(err instanceof Error ? err.message : String(err))
    process.exitCode = 1
  })
}
