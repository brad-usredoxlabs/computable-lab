/**
 * Unit test for the bootstrap-admin CLI core function — calls
 * bootstrapAdminCredential() directly over real CredentialStore +
 * SessionStore instances (no TTY mocking, no readline).
 */
import { describe, expect, it, beforeEach, afterEach } from 'vitest'
import { mkdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { CredentialStore, verifyPassword } from '../security/CredentialStore.js'
import { SessionStore } from '../security/SessionStore.js'
import { LOCAL_ADMIN_USER_ID } from '../security/LocalIdentityService.js'
import { bootstrapAdminCredential } from './bootstrapAdmin.js'

const tmp = resolve(tmpdir(), 'cl-bootstrap-admin-test')

beforeEach(() => rmSync(tmp, { recursive: true, force: true }))
afterEach(() => rmSync(tmp, { recursive: true, force: true }))

describe('bootstrapAdminCredential (CLI core, no TTY)', () => {
  it('writes a working admin verifier and revokes ALL sessions', async () => {
    const authDir = join(tmp, 'auth')
    mkdirSync(authDir, { recursive: true })
    const creds = new CredentialStore(authDir)
    const sessions = new SessionStore(authDir)

    // Pre-existing state: another user's session + an admin session are live.
    const bradToken = await sessions.create('USR-BRAD')
    const adminToken = await sessions.create(LOCAL_ADMIN_USER_ID)
    expect(await sessions.resolve(bradToken)).toBe('USR-BRAD')
    expect(await sessions.resolve(adminToken)).toBe(LOCAL_ADMIN_USER_ID)
    expect(await creds.hasCredential(LOCAL_ADMIN_USER_ID)).toBe(false)

    await bootstrapAdminCredential(creds, sessions, 'operator-chose-this1')

    // The admin now has a verifier that actually verifies the chosen password.
    const verifier = await creds.getVerifier(LOCAL_ADMIN_USER_ID)
    expect(verifier).not.toBeNull()
    expect(verifyPassword('operator-chose-this1', verifier!)).toBe(true)
    expect(verifyPassword('wrong-password', verifier!)).toBe(false)

    // Every session — not just the admin's — is revoked.
    expect(await sessions.resolve(bradToken)).toBeNull()
    expect(await sessions.resolve(adminToken)).toBeNull()
  })

  it('revoked sessions stay revoked across a store reload (persisted, not just cache)', async () => {
    const authDir = join(tmp, 'auth')
    mkdirSync(authDir, { recursive: true })
    const creds = new CredentialStore(authDir)
    const sessions = new SessionStore(authDir)
    const token = await sessions.create('USR-BRAD')

    await bootstrapAdminCredential(creds, sessions, 'persist-me-123')

    const sessionsReloaded = new SessionStore(authDir)
    const credsReloaded = new CredentialStore(authDir)
    expect(await sessionsReloaded.resolve(token)).toBeNull()
    expect(await credsReloaded.hasCredential(LOCAL_ADMIN_USER_ID)).toBe(true)
  })

  it('overwrites an existing admin verifier (re-claim escape hatch) without touching other users', async () => {
    const authDir = join(tmp, 'auth')
    mkdirSync(authDir, { recursive: true })
    const creds = new CredentialStore(authDir)
    const sessions = new SessionStore(authDir)
    await creds.setVerifier('USR-BRAD', 'deadbeef:cafe')
    const bradToken = await sessions.create('USR-BRAD')

    await bootstrapAdminCredential(creds, sessions, 'first-admin-pass1')
    await bootstrapAdminCredential(creds, sessions, 'second-admin-pass2')

    const verifier = await creds.getVerifier(LOCAL_ADMIN_USER_ID)
    expect(verifyPassword('second-admin-pass2', verifier!)).toBe(true)
    expect(verifyPassword('first-admin-pass1', verifier!)).toBe(false)
    // BRAD's verifier is untouched; his session (created after the first
    // bootstrap) was revoked by the second run, but his credential survives.
    expect(await creds.getVerifier('USR-BRAD')).toBe('deadbeef:cafe')
    expect(await sessions.resolve(bradToken)).toBeNull()
  })
})
