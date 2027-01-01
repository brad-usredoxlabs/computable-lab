import {knowledgeDependencyIds} from '../security/knowledgeDependencies.js';
import {paperEvidenceSources} from '../security/paperEvidenceSources.js';
import { parseRecord } from '../store/RecordParser.js';
import { REVISION_SCHEMA, contentHash, object } from '../revisions/RecordRevisionService.js';
import type { ReadView } from '../security/SourceReadService.js';
import type { RepoAdapter } from '../repo/types.js';
import type { IndexEntry } from '../index/types.js';
import type { Validator } from '../validation/types.js';
import type { PassagePolicy } from './policy.js';
import { SourceUnavailable, type SourceVersion, type CommittedRecord } from './types.js';
import type { SourcePin } from '../provenance/ActionContext.js';
export class SourceVersions {
    constructor(readonly repo: RepoAdapter, readonly policy: PassagePolicy, readonly validator: Validator) { }
    adapter(schemaId: string): string | undefined { return Object.entries(this.policy.sourceAdapters).find(([id, a]) => this.policy.adapters[id] && a.enabled && a.sourceKind === 'record' && a.schemaIds.includes(schemaId))?.[0]; }
    async header(entry: IndexEntry, commit?: string): Promise<CommittedRecord> {
        if (!this.repo.captureSnapshot || !this.repo.getFileHeader)
            throw new SourceUnavailable('version-unavailable');
        const current = await this.repo.captureSnapshot(), snapshot = { repositoryId: current.repositoryId, commit: commit ?? current.commit };
        const header = await this.repo.getFileHeader(entry.path, snapshot);
        if (!header)
            throw new SourceUnavailable('version-unavailable');
        return { kind: 'record-commit', recordId: entry.recordId, schemaId: entry.schemaId, repositoryId: snapshot.repositoryId, commit: snapshot.commit, path: entry.path, blobHash: header.blobSha };
    }
    async verifiedHeader(version:CommittedRecord){
        if (!this.repo.getFileHeader || !this.repo.captureSnapshot)
            throw new SourceUnavailable('version-unavailable');
        const current = await this.repo.captureSnapshot();
        if (current.repositoryId !== version.repositoryId)
            throw new SourceUnavailable('version-unavailable');
        if (version.commit !== current.commit && (!this.repo.isAncestorCommit || !await this.repo.isAncestorCommit(version.commit, current)))
            throw new SourceUnavailable('version-unavailable');
        const snapshot = { repositoryId: version.repositoryId, commit: version.commit };
        const header = await this.repo.getFileHeader(version.path, snapshot);
        if (!header || header.blobSha !== version.blobHash)
            throw new SourceUnavailable('version-unavailable');
        return header;
    }
    async committed(version: CommittedRecord): Promise<Record<string, unknown>> {
        const header=await this.verifiedHeader(version),snapshot={repositoryId:version.repositoryId,commit:version.commit};
        const adapter = this.adapter(version.schemaId);
        const limit = adapter && this.policy.adapters[adapter]?.maxSourceBytes;
        if (header.size > (limit || this.policy.maxSourceBytes))
            throw new SourceUnavailable('budget-exceeded');
        const file = await this.repo.getFile(version.path, snapshot);
        if (!file || file.blobSha !== version.blobHash)
            throw new SourceUnavailable('version-unavailable');
        const record = parseRecord(file.content, version.path).envelope;
        if (!record || record.recordId !== version.recordId || record.schemaId !== version.schemaId || !this.validator.validate(record.payload, record.schemaId).valid)
            throw new SourceUnavailable('version-unavailable');
        return object(record.payload);
    }
    /** Exact structured source reader. Admission belongs to the installed graph
     * catalog, independently of the narrower searchable-text corpus. No capture
     * or fallback-to-head occurs while resolving a versioned reference. */
    async recordVersion(pin: Omit<SourcePin, 'contentHash'> & {contentHash?:string}, view:ReadView, admitted:ReadonlySet<string>):Promise<{version:SourceVersion;payload:Record<string,unknown>;schemaId:string}> {
        const entry=view.entries.get(pin.id),revision=view.entries.get(pin.revisionRef.id);
        if(!entry||!admitted.has(entry.schemaId)||!revision||revision.schemaId!==REVISION_SCHEMA||!view.ids.has(pin.id)||!view.ids.has(revision.recordId))throw new SourceUnavailable();
        const raw=await this.committed(await this.header(revision,view.commit)),payload=object(raw.snapshot),hash=contentHash(payload);
        if([...knowledgeDependencyIds(payload),...(entry.kind==='evidence'?paperEvidenceSources(payload):[])].some(id=>!view.ids.has(id)))throw new SourceUnavailable();
        if(raw.sourceRecordId!==pin.id||raw.sourceSchemaId!==entry.schemaId||raw.contentHash!==hash||pin.contentHash&&pin.contentHash!==hash||!this.validator.validate(payload,entry.schemaId).valid)throw new SourceUnavailable('version-unavailable');
        return {version:{kind:'record',ref:{...pin,contentHash:hash}},payload,schemaId:entry.schemaId};
    }
    async pinned(pin: SourcePin, view: ReadView): Promise<{
        version: SourceVersion;
        payload: Record<string, unknown>;
        adapterId: string;
    }> {
        const entry = view.entries.get(pin.id), revision = view.entries.get(pin.revisionRef.id);
        // Check schema admission BEFORE loading a revision; numeric artifacts are outside this corpus.
        const adapterId = entry && this.adapter(entry.schemaId);
        if (!adapterId || !revision || revision.schemaId !== REVISION_SCHEMA || !view.ids.has(pin.id) || !view.ids.has(revision.recordId))
            throw new SourceUnavailable();
        const raw = await this.committed(await this.header(revision, view.commit));
        const payload = object(raw.snapshot);
        if([...knowledgeDependencyIds(payload),...(entry!.kind==='evidence'?paperEvidenceSources(payload):[])].some(id=>!view.ids.has(id)))throw new SourceUnavailable();
        if (raw.sourceRecordId !== pin.id || raw.sourceSchemaId !== entry.schemaId || raw.contentHash !== pin.contentHash || contentHash(payload) !== pin.contentHash)
            throw new SourceUnavailable('version-unavailable');
        return { version: { kind: 'record', ref: pin }, payload, adapterId };
    }
}
