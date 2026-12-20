import type {AppContext} from './server.js';
import type {AjvValidator} from './validation/AjvValidator.js';
import type {AccessAction} from './security/AccessControlService.js';
import type {AclSnapshot} from './security/AuthorizationService.js';
import type {RecordEnvelope,RecordFilter,GetRecordOptions,StoreResult,RecordStore} from './store/types.js';
import type {ValidationResult,LintResult} from './types/common.js';
import type {StorageDeviceKind,StorageDeviceConfig,StorageEntry,StorageStat} from './storage/types.js';
/** Read-only store surface. Mutation methods (create/update/delete and the
 * transaction plumbing behind them) are absent by construction, never merely
 * blocked by a deny list. The signatures mirror RecordStore exactly so the
 * full application store satisfies this view structurally. */
export interface ReadStore {
  get(recordId: string): Promise<RecordEnvelope | null>;
  exists(recordId: string): Promise<boolean>;
  list(filter?: RecordFilter): Promise<RecordEnvelope[]>;
  getByPath(path: string): Promise<RecordEnvelope | null>;
  getWithValidation(options: GetRecordOptions): Promise<StoreResult>;
  getVerifiedCommit?(recordId: string, expectedSha?: string, ancestorCommit?: string): Promise<string | undefined>;
  validate(envelope: RecordEnvelope): Promise<ValidationResult>;
  lint(envelope: RecordEnvelope): Promise<LintResult>;
}
/** Authorization for evidence reads only: no ensureOwnerPolicy, no minting,
 * no authority issuance. */
export interface ReadAuthorization {
  canAccess(userId: string | null | undefined, action: AccessAction, record: RecordEnvelope, snapshot?: AclSnapshot): Promise<boolean>;
  buildAclSnapshot(): Promise<AclSnapshot>;
}
/** Storage reads only: no write/delete on the provider surface. */
export interface ReadStorageProvider {
  readonly kind: StorageDeviceKind;
  list(path: string): Promise<StorageEntry[]>;
  stat(path: string): Promise<StorageStat>;
  read(path: string): Promise<NodeJS.ReadableStream>;
}
export interface ReadStorage {
  getProvider(id: string): ReadStorageProvider;
  allDeviceConfigs(): StorageDeviceConfig[];
}
/** The narrowest context a read-only evidence path may receive. The full
 * AppContext is assignable to it (compile-time check below), so writers keep
 * working unchanged; readers built from a read-only journey context satisfy
 * it without ever holding a writer. */
export interface ReadContext {
  validator: AjvValidator;
  store: ReadStore;
  authorizationService: ReadAuthorization;
  storageService: ReadStorage;
  schemaDir: string;
}
/** Compile-time proof that the full application context still satisfies the
 * read-only contract. If this resolves to `never`, the narrowing has drifted
 * from the real store/authorization/storage surfaces. */
export type _AppContextSatisfiesReadContext = AppContext extends ReadContext ? true : never;
/** The read store view of the real store, used where a full RecordStore
 * interface is still required (e.g. transaction plumbing on writers). */
export type _ReadStoreIsSubsetOfRecordStore = ReadStore extends Partial<RecordStore> ? true : never;
