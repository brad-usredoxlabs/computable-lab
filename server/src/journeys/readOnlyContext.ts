import {readFileSync} from 'node:fs';
import {parse} from 'yaml';
import type {AppContext} from '../server.js';
import type {AclSnapshot} from '../security/AuthorizationService.js';
import type {ReadContext,ReadStorageProvider} from '../readContext.js';
/** The narrow context type fact readers receive. Alias of the shared
 * ReadContext so journey modules keep one name for one contract. */
export type JourneyReadContext = ReadContext;
const READ_STORE_METHODS = ['get','exists','list','getByPath','getWithValidation','getVerifiedCommit','validate','lint'] as const;
const PROVIDER_READ_METHODS = ['kind','list','stat','read'] as const;
const OVER_BOUND = 'Journey evidence exceeds the configured read bound; no partial projection is returned.';
/** Build the explicit, allowlisted read-only context handed to journey fact
 * readers. Nothing is spread from AppContext: every reachable surface is
 * constructed here, mutation-capable methods are absent (property access is a
 * named refusal, not a silent undefined), and store reads are bounded by the
 * configured maxReadRecords. */
export function readOnlyJourneyContext(ctx: AppContext): JourneyReadContext {
  const {maxReadRecords} = parse(readFileSync(new URL('../../../config/journey/presentation-policy.yaml', import.meta.url), 'utf8')) as {maxReadRecords: number};
  if (!Number.isSafeInteger(maxReadRecords) || maxReadRecords < 1) throw new Error('Invalid journey read bound.');
  const observedRecords = new Set<string>();
  const overBound = () => { if (observedRecords.size > maxReadRecords) throw new Error(OVER_BOUND); };
  // Read-only store view: only the read methods exist; every other property
  // access (create/update/delete/transaction plumbing) is a named refusal.
  const store = new Proxy({} as JourneyReadContext['store'], {
    get(_target, key: string) {
      if (!(READ_STORE_METHODS as readonly string[]).includes(key)) throw new Error('Journey fact readers cannot mutate scientific records: ' + key + ' is not a read operation.');
      const value = (ctx.store as unknown as Record<string, unknown>)[key];
      if (typeof value !== 'function') return value;
      const bound = (value as (...args: unknown[]) => unknown).bind(ctx.store);
      return async (...args: unknown[]) => {
        overBound();
        if (key === 'get') {
          const id = String(args[0]);
          // The bound counts distinct records: an unobserved record beyond the
          // budget is refused before the real store is touched, so an over-budget
          // projection can never be truncated into a plausible partial result.
          if (!observedRecords.has(id) && observedRecords.size >= maxReadRecords) throw new Error(OVER_BOUND);
          observedRecords.add(id);
        }
        const result = await (bound as (...a: unknown[]) => Promise<unknown>)(...args);
        if (key === 'list' && Array.isArray(result) && result.length > maxReadRecords) throw new Error(OVER_BOUND);
        return result;
      };
    },
  });
  // Authorization for evidence reads only. ACL snapshot is memoized per
  // projection; authority issuance and owner-policy minting are absent.
  let authority: AclSnapshot | undefined;
  const snapshot = async () => authority ??= await ctx.authorizationService.buildAclSnapshot();
  const authorizationService = new Proxy({} as JourneyReadContext['authorizationService'], {
    get(_target, key: string) {
      if (key === 'canAccess') return async (userId: Parameters<ReadContext['authorizationService']['canAccess']>[0], action: Parameters<ReadContext['authorizationService']['canAccess']>[1], record: Parameters<ReadContext['authorizationService']['canAccess']>[2], snapshotArg?: Parameters<ReadContext['authorizationService']['canAccess']>[3]) => ctx.authorizationService.canAccess(userId, action, record, snapshotArg ?? await snapshot());
      if (key === 'buildAclSnapshot') return snapshot;
      throw new Error('Journey fact readers cannot issue authority or owner policies: ' + key + ' is not a read operation.');
    },
  });
  // Storage reads only: providers expose kind/list/stat/read; write and
  // delete are absent by named refusal.
  const readOnlyProvider = (provider: unknown): ReadStorageProvider => new Proxy(provider as unknown as Record<string, unknown>, {
    get(target, key: string) {
      if (!(PROVIDER_READ_METHODS as readonly string[]).includes(key)) throw new Error('Journey fact readers have read-only storage access: ' + key + ' is not a read operation.');
      const value = Reflect.get(target, key);
      return typeof value === 'function' ? (value as (...a: unknown[]) => unknown).bind(target) : value;
    },
  }) as unknown as ReadStorageProvider;
  const storageService: JourneyReadContext['storageService'] = {
    getProvider: id => readOnlyProvider(ctx.storageService.getProvider(id)),
    allDeviceConfigs: () => ctx.storageService.allDeviceConfigs(),
  };
  const allowed = new Set(['validator', 'store', 'authorizationService', 'storageService', 'schemaDir']);
  const base: Record<string, unknown> = {validator: ctx.validator, store, authorizationService, storageService, schemaDir: ctx.schemaDir};
  // Unknown properties are unreachable, not merely untyped: reaching for a
  // writer-shaped key (repoAdapter, ownership policies, sessions) is a named
  // refusal rather than a silent undefined.
  return new Proxy(base as unknown as JourneyReadContext, {
    get(target, key) {
      const name = String(key);
      if (allowed.has(name)) return (target as unknown as Record<string, unknown>)[name];
      if (name === 'repoAdapter') throw new Error('Journey fact readers must use the authorized read store.');
      throw new Error('Journey fact readers receive an allowlisted read-only context; ' + name + ' is not available.');
    },
    has(_target, key) { const name = String(key); return allowed.has(name) && name in base; },
  });
}
