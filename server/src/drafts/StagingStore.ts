import type { RecordStore, RecordEnvelope } from '../store/types.js';
import { contentHash, object, token } from '../revisions/RecordRevisionService.js';

/** A capability boundary: no mutation reaches the backing store during compilation. */
export function stagingStore(backing: RecordStore, hidden: Set<string> = new Set(), options: {
  allowUpdates?: boolean;
  baselines?: Map<string, RecordEnvelope>;
  ancestorPins?: Map<string,{commit:string;token:string}>;
  canWrite?: (record: RecordEnvelope) => Promise<boolean>;
  sourceListingLimit?: number;
  canReadSource?: (record: RecordEnvelope) => Promise<boolean>;
} = {}) {
  const writes = new Map<string, RecordEnvelope>();
  const updates = new Map<string, RecordEnvelope>();
  const reads = new Map<string, string>();
  const get = async (id: string) => {
    if (writes.has(id)) return structuredClone(writes.get(id)!);
    if (hidden.has(id)) return null;
    const record = options.baselines?.get(id) ?? await backing.get(id);
    if (record) reads.set(id, contentHash(record.payload));
    return record;
  };
  const prohibited = async (): Promise<never> => { throw new Error('This operation is unavailable during draft compilation.'); };
  const store: RecordStore = {
    get, exists: async id => !!await get(id),
    getByPath: prohibited, getWithValidation: prohibited,
    // Explicit, bounded discovery of readable canonical sources. Staged creates
    // are not discovery inputs; get() records the source versions for acceptance.
    list: async filter => {
      if(!options.sourceListingLimit||!options.canReadSource||!filter?.limit||filter.limit>options.sourceListingLimit)return prohibited();
      const records=await backing.list(filter),visible:RecordEnvelope[]=[];
      if(records.length===filter.limit)throw new Error('Source discovery reached its declared limit; a complete dependency review cannot be established.');
      for(const record of records){if(hidden.has(record.recordId)||!await options.canReadSource(record))continue;const source=await get(record.recordId);if(source)visible.push(structuredClone(source))}
      return visible;
    },
    getVerifiedCommit: async (id, sha) => {
      if(writes.has(id))return;
      const pin=options.ancestorPins?.get(id);
      return pin&&pin.token===sha?backing.getVerifiedCommit?.(id,sha,pin.commit):backing.getVerifiedCommit?.(id,sha);
    },
    validate: envelope => backing.validate(envelope), lint: envelope => backing.lint(envelope),
    update: async ({ envelope, expectedSha }) => {
      if (!options.allowUpdates) return prohibited();
      const before = updates.get(envelope.recordId) ?? await get(envelope.recordId);
      if (!before || before.schemaId !== envelope.schemaId) return { success: false, error: 'Update source is unavailable or its schema changed.' };
      if (expectedSha && token(before) !== expectedSha) return { success: false, error: 'Update source changed during compilation. Reload and review.' };
      if (!options.canWrite || !await options.canWrite(before)) return { success: false, error: 'Write access denied.' };
      const validation = await backing.validate(envelope);
      if (!validation.valid) return { success: false, validation, error: 'Validation failed' };
      const lint = await backing.lint(envelope);
      if (!lint.valid) return { success: false, lint, error: `Lint failed: ${JSON.stringify(lint)}` };
      const baseline=structuredClone(before),commit=await backing.getVerifiedCommit?.(before.recordId,token(before));
      if(commit)baseline.meta={...baseline.meta,gitCommit:commit};
      updates.set(envelope.recordId, baseline);
      writes.set(envelope.recordId, structuredClone(envelope));
      return { success: true, envelope: structuredClone(envelope) };
    }, delete: prohibited,
    create: async ({ envelope }) => {
      if (await get(envelope.recordId)) return { success: false, error: 'Record already exists.' };
      const validation = await backing.validate(envelope);
      if (!validation.valid) return { success: false, validation, error: 'Validation failed' };
      const lint = await backing.lint(envelope);
      if (!lint.valid) return { success: false, lint, error: `Lint failed: ${JSON.stringify(lint)}` };
      writes.set(envelope.recordId, structuredClone(envelope));
      return { success: true, envelope: structuredClone(envelope) };
    },
  };
  return { store, writes, reads, updates, owns: (record: RecordEnvelope) => writes.has(record.recordId) && !!object(record.payload) };
}
