import type { FastifyRequest } from 'fastify';
import type { RecordEnvelope } from '../types/RecordEnvelope.js';
import type { RecordStore } from '../store/types.js';
import type { SessionStore } from './SessionStore.js';

export const LOCAL_ADMIN_USER_ID = 'USR-LOCAL-ADMIN';
export const USER_SCHEMA_ID = 'https://computable-lab.com/schema/computable-lab/user.schema.yaml';

export interface ResolvedRequestUser {
  userId: string | null;
  userRecord?: RecordEnvelope;
  isSystem: boolean;
  reason?: string;
}

function headerString(value: string | string[] | undefined): string | undefined {
  if (Array.isArray(value)) return value[0];
  return value;
}

export function isActiveUser(envelope: RecordEnvelope | null): envelope is RecordEnvelope {
  if (!envelope) return false;
  const payload = envelope.payload as Record<string, unknown>;
  return payload.kind === 'user' && payload.status === 'active';
}

export class LocalIdentityService {
  constructor(
    private readonly store: RecordStore,
    private readonly sessionStore?: SessionStore,
    /**
     * Optional `hasCredential` hook (typically CredentialStore.hasCredential).
     * Wired => the explicit USR-LOCAL-ADMIN header is honored ONLY while the
     * admin has no credential (the bootstrap window), and self-closes the
     * moment a credential exists. Absent => fail closed on the admin header
     * (no bootstrap window; the system works with the hook ripped out).
     */
    private readonly hasCredential?: (userId: string) => Promise<boolean>,
  ) {}

  /* Resolve the strongest identity signal: a valid session token first, then
     an explicit x-user-id header, then the active local user fallback. */
  private async resolveSessionUserId(request: FastifyRequest): Promise<string | null> {
    if (this.sessionStore) {
      const token = headerString(request.headers['x-cl-session']);
      if (token) return this.sessionStore.resolve(token);
    }
    return null;
  }

  // The operator CLI can provision a credential before the account exists.
  async initializeAccounts(): Promise<void> {
    if (await this.hasCredential?.(LOCAL_ADMIN_USER_ID)) {
      if (!(await this.store.get(LOCAL_ADMIN_USER_ID))) await this.upsertAdminRecord();
      return;
    }
    await this.ensureLocalAdminUser();
  }

  async ensureLocalAdminUser(): Promise<RecordEnvelope | null> {
    const existingUsers = await this.store.list({ kind: 'user', limit: 1000 });
    const activeUser = existingUsers.find((user) => isActiveUser(user) && user.recordId !== LOCAL_ADMIN_USER_ID);
    if (activeUser) return activeUser;

    return this.upsertAdminRecord();
  }

  /* Fetch the ADMIN record specifically, creating it if missing/invalid —
     WITHOUT ensureLocalAdminUser()'s "first active non-admin user" preference. */
  private async upsertAdminRecord(): Promise<RecordEnvelope | null> {
    const existingAdmin = await this.store.get(LOCAL_ADMIN_USER_ID);
    if (isActiveUser(existingAdmin)) return existingAdmin;

    const now = new Date().toISOString();
    const envelope: RecordEnvelope = {
      recordId: LOCAL_ADMIN_USER_ID,
      schemaId: USER_SCHEMA_ID,
      payload: {
        kind: 'user',
        recordId: LOCAL_ADMIN_USER_ID,
        username: 'local-admin',
        displayName: 'Local Admin',
        status: 'active',
        email: 'admin@computable-lab.local',
        createdAt: now,
        updatedAt: now,
      },
      meta: {
        createdAt: now,
        updatedAt: now,
        createdBy: 'system',
      },
    };

    const created = await this.store.create({
      envelope,
      message: 'Bootstrap local admin user',
      skipLint: true,
    });
    if (!created.success) {
      console.warn(`Failed to bootstrap local admin user: ${created.error ?? 'unknown error'}`);
      return null;
    }
    return created.envelope ?? envelope;
  }

  /** Privileged writes opt in to explicit identity: no local-user fallback,
   * no recovery from an invalid session, and no closed bootstrap header. */
  async resolveRequestUser(
    request: FastifyRequest,
    options: { requireExplicitIdentity?: boolean; requireSessionIdentity?: boolean } = {},
  ): Promise<ResolvedRequestUser> {
    // Strongest identity signal: a valid session token.
    const sessionUserId = await this.resolveSessionUserId(request);
    if (sessionUserId) {
      const record = await this.store.get(sessionUserId);
      if (isActiveUser(record)) {
        return { userId: sessionUserId, userRecord: record, isSystem: false };
      }
      return {
        userId: null,
        isSystem: false,
        reason: `Session resolves to an inactive user: ${sessionUserId}`,
      };
    }

    /* Under POL-REGULATED, governed writes/transitions/signatures require a
       verified x-cl-session token; bare x-user-id is rejected (no fallback to
       local admin, no header-only promotion). */
    if (options.requireSessionIdentity) {
      return { userId: null, isSystem: false, reason: 'IDENTITY_REQUIRED' };
    }

    // Privileged callers must never promote a failed session to the local
    // user fallback, even if the request also carries a user-id header.
    if (options.requireExplicitIdentity && request.headers['x-cl-session'] !== undefined) {
      return { userId: null, isSystem: false, reason: 'A valid session is required.' };
    }

    const explicitUserId =
      headerString(request.headers['x-user-id']) ??
      headerString(request.headers['x-computable-user-id']);

    if (explicitUserId) {
      if (explicitUserId === LOCAL_ADMIN_USER_ID) {
        /* Self-closing bootstrap window: the admin header resolves to the
           ADMIN record (isSystem true) ONLY while the predicate is wired AND
           the admin has NO credential. Once a credential exists — or if the
           predicate is not wired at all (fail closed) — the header is dead
           and we fall through to the ensureLocalAdminUser() fallback below. */
        const bootstrapWindowOpen =
          this.hasCredential !== undefined && !(await this.hasCredential(LOCAL_ADMIN_USER_ID));
        if (bootstrapWindowOpen) {
          // Fetch/create the ADMIN record directly — do NOT route through
          // ensureLocalAdminUser()'s "first active non-admin user" preference.
          const admin = await this.upsertAdminRecord();
          if (isActiveUser(admin)) {
            return { userId: LOCAL_ADMIN_USER_ID, userRecord: admin, isSystem: true };
          }
        }
        if (options.requireExplicitIdentity) {
          return { userId: null, isSystem: false, reason: 'The bootstrap admin header is unavailable. Sign in.' };
        }
        const fallback = await this.ensureLocalAdminUser();
        if (isActiveUser(fallback)) {
          return {
            userId: fallback.recordId,
            userRecord: fallback,
            isSystem: fallback.recordId === LOCAL_ADMIN_USER_ID,
          };
        }
      }

      const record = await this.store.get(explicitUserId);
      if (!isActiveUser(record)) {
        return {
          userId: null,
          isSystem: false,
          reason: `Unknown or inactive user: ${explicitUserId}`,
        };
      }
      return { userId: explicitUserId, userRecord: record, isSystem: false };
    }

    if (options.requireExplicitIdentity) {
      return { userId: null, isSystem: false, reason: 'An explicit identity is required.' };
    }

    const admin = await this.ensureLocalAdminUser();
    if (!isActiveUser(admin)) {
      return {
        userId: null,
        isSystem: false,
        reason: 'No active local user is available',
      };
    }

    return {
      userId: admin.recordId,
      userRecord: admin,
      isSystem: admin.recordId === LOCAL_ADMIN_USER_ID,
    };
  }
}
