import type { FastifyReply, FastifyRequest } from 'fastify';
import type { RecordStore } from '../../store/types.js';
import type { CredentialStore } from '../../security/CredentialStore.js';
import type { SessionStore } from '../../security/SessionStore.js';
import type { LocalIdentityService } from '../../security/LocalIdentityService.js';
import type { RecordHandlers } from './RecordHandlers.js';
import { isActiveUser, LOCAL_ADMIN_USER_ID } from '../../security/LocalIdentityService.js';
import { verifyPassword, hashPassword } from '../../security/CredentialStore.js';
import type { AuditEventService } from '../../governance/AuditEventService.js';

export interface AuthHandlerOptions {
  store: RecordStore;
  credentialStore: CredentialStore;
  sessionStore: SessionStore;
  identityService?: LocalIdentityService;
  /**
   * Best-effort §10 audit hooks (login_success / login_failed). Absent →
   * no events emitted (system works with the wiring ripped out).
   */
  auditService?: AuditEventService;
}

function payloadOf(env: { payload?: unknown } | null | undefined): Record<string, unknown> {
  const p = env?.payload;
  return p && typeof p === 'object' ? (p as Record<string, unknown>) : {};
}

function asString(value: unknown): string | undefined {
  return typeof value === 'string' && value.length > 0 ? value : undefined;
}

/** Find an active user record by username (or displayName fallback). */
async function findUserByUsername(store: RecordStore, username: string) {
  const users = await store.list({ kind: 'user', limit: 10000 });
  const exact = users.find((u) => {
    const p = payloadOf(u);
    return (asString(p.username) ?? '').toLowerCase() === username.toLowerCase();
  });
  if (exact) return exact;
  return users.find((u) => {
    const p = payloadOf(u);
    return (asString(p.displayName) ?? '').toLowerCase() === username.toLowerCase();
  }) ?? null;
}

export function createAuthHandlers(options: AuthHandlerOptions) {
  const { store, credentialStore, sessionStore, identityService, auditService } = options;

  /** §10 login audit — best-effort, never fails or alters the auth response. */
  const auditLogin = (outcome: 'login_success' | 'login_failed', actor: string, username: string, reason?: string): void => {
    if (!auditService) return;
    void auditService
      .append({
        actor,
        action: outcome,
        subjectType: 'session',
        subjectId: actor,
        data: { username, ...(reason !== undefined ? { reason } : {}) },
      })
      .catch(() => {});
  };

  // Only the authenticated installation operator can nominate a first admin.
  // A scoped QMS administrator does not administer the lab.
  async function setupState(request: FastifyRequest) {
    const actor = await identityService?.resolveRequestUser(request, { requireSessionIdentity: true });
    if (!actor?.userId) return null;
    const grants = await store.list({ kind: 'role-grant', limit: 10000 });
    for (const grant of grants) {
      const g = payloadOf(grant);
      if (!g.lifecycleId && Array.isArray(g.roles) && g.roles.includes('admin') &&
          typeof g.userId === 'string' && g.userId !== LOCAL_ADMIN_USER_ID &&
          isActiveUser(await store.get(g.userId))) return { needed: false };
    }
    if (actor.userId !== LOCAL_ADMIN_USER_ID) return { needed: true };
    const candidates = [];
    for (const user of await store.list({ kind: 'user', limit: 10000 })) {
      if (user.recordId === LOCAL_ADMIN_USER_ID || !isActiveUser(user) ||
          !(await credentialStore.hasCredential(user.recordId))) continue;
      const p = payloadOf(user);
      candidates.push({ id: user.recordId, name: String(p.displayName || p.username || user.recordId) });
    }
    return { needed: true, candidates };
  }

  return {
    async labSetup(request: FastifyRequest, reply: FastifyReply) {
      reply.header('Cache-Control', 'no-store');
      const state = await setupState(request);
      if (!state) return reply.status(401).send({ message: 'Sign in to check lab setup.' });
      return state;
    },

    async assignInitialAdmin(request: FastifyRequest<{ Body: { userId: string } }>, reply: FastifyReply,
                             records: RecordHandlers) {
      const state = await setupState(request);
      if (!state?.needed) return reply.status(state ? 409 : 401).send({ message: 'Lab setup unavailable.' });
      const userId = request.body?.userId;
      if (!state.candidates?.some(c => c.id === userId))
        return reply.status(403).send({ message: 'Sign in as local-admin and choose an active account with a password.' });
      // A single record ID also protects against competing first-run submissions.
      const body = {
        schemaId: 'https://computable-lab.com/schema/computable-lab/role-grant.schema.yaml',
        payload: { kind: 'role-grant', recordId: 'GRANT-INITIAL-LAB-ADMIN', userId, roles: ['admin'] },
        message: 'Assign initial lab administrator ' + userId,
      };
      return records.createRecord(Object.assign(request, { body }), reply);
    },

    // POST /auth/login  { username, password }
    async login(
      request: FastifyRequest<{ Body: { username?: string; password?: string } }>,
      reply: FastifyReply,
    ): Promise<unknown> {
      const username = asString(request.body?.username);
      const password = asString(request.body?.password);
      if (!username || !password) {
        reply.status(400);
        return { error: 'BAD_REQUEST', message: 'username and password are required' };
      }

      const user = await findUserByUsername(store, username);
      if (!user || payloadOf(user).status !== 'active') {
        auditLogin('login_failed', 'unknown', username, user ? 'inactive' : 'unknown_user');
        reply.status(401);
        return { error: 'INVALID_CREDENTIALS', message: 'Invalid username or password' };
      }
      const userId = user.recordId;

      const verifier = await credentialStore.getVerifier(userId);
      if (!verifier) {
        // Existing users without a password can't log in yet (see A4/A5).
        auditLogin('login_failed', userId, username, 'no_verifier');
        reply.status(401);
        return { error: 'INVALID_CREDENTIALS', message: 'Invalid username or password' };
      }
      if (!verifyPassword(password, verifier)) {
        auditLogin('login_failed', userId, username, 'bad_password');
        reply.status(401);
        return { error: 'INVALID_CREDENTIALS', message: 'Invalid username or password' };
      }

      const token = await sessionStore.create(userId);
      auditLogin('login_success', userId, username);
      return { success: true, token, userId };
    },

    // POST /auth/logout  (revokes the presented session token)
    async logout(request: FastifyRequest, _reply: FastifyReply): Promise<unknown> {
      const token = headerString(request.headers['x-cl-session']);
      if (token) await sessionStore.revoke(token);
      return { success: true };
    },

    // POST /auth/set-password  { password }  (self-service: sets the CURRENT user's password)
    // Lets a pre-auth user (e.g. USR-BRAD, created before auth existed) establish
    // a password so they can actually log in. Resolves the caller from the
    // request (session/x-user-id), so a user can only set their OWN password.
    async setPassword(
      request: FastifyRequest<{ Body: { password?: string } }>,
      reply: FastifyReply,
    ): Promise<unknown> {
      if (!identityService) {
        reply.status(503);
        return { error: 'APP_NOT_READY', message: 'Identity service not configured.' };
      }
      const password = asString(request.body?.password);
      if (!password || password.length < 8) {
        reply.status(400);
        return { error: 'BAD_REQUEST', message: 'password is required (min 8 chars)' };
      }
      const resolved = await identityService.resolveRequestUser(request);
      /* Platform primitive (like `localAdmin` in the authoring DSL), not a
         business rule: the local admin may set its OWN password only inside
         the first-run bootstrap window — it is a system identity, but with no
         credential yet there is no other way to give it one. The window
         self-closes the moment a verifier exists; everything else that
         resolves as isSystem stays rejected. */
      const adminBootstrapWindow =
        resolved.userId === LOCAL_ADMIN_USER_ID &&
        !(await credentialStore.hasCredential(LOCAL_ADMIN_USER_ID));
      if (!resolved.userId || (resolved.isSystem && !adminBootstrapWindow) || !(await store.get(resolved.userId))) {
        reply.status(403);
        return { error: 'NO_CURRENT_USER', message: 'No concrete current user to set a password for (system identity).' };
      }
      await credentialStore.setVerifier(resolved.userId, hashPassword(password));
      return { success: true, userId: resolved.userId };
    },
  };
}

function headerString(value: string | string[] | undefined): string | undefined {
  if (Array.isArray(value)) return value[0];
  return value;
}

export type AuthHandlers = ReturnType<typeof createAuthHandlers>;