import { requireOrdinaryBatch } from '../security/ProvisionalBoundary.js';
import {knowledgeDependencyIds} from '../security/knowledgeDependencies.js';
import { paperEvidenceSources } from '../security/paperEvidenceSources.js';
import {MetadataCache,metadataCacheVersion} from './MetadataCache.js';
import type {RecordEnvelope} from '../types/RecordEnvelope.js';
import type { RecordWriteBatch } from '../store/transactionTypes.js';
import { serializeRecord } from '../store/RecordParser.js';
/**
 * IndexManager — Manages the record index for fast tree navigation and search.
 * 
 * The index is derived from YAML record files and stored as JSONL.
 * It is NOT the source of truth - records are authoritative.
 */

import { createHash } from 'crypto';
import type { RepoAdapter } from '../repo/types.js';
import { parseRecord } from '../store/RecordParser.js';
import type {
  IndexEntry,
  RecordIndex,
  StudyTreeNode,
  ExperimentTreeNode,
  RunTreeNode,
  ArtifactSummaryEntry,
  IndexQuery,
} from './types.js';
import { resolveSeedRecordsDir } from './seedRecordsDir.js';
import { readdirSync, statSync, readFileSync } from 'node:fs';
import { join, extname } from 'node:path';

const INDEX_VERSION = 1;
const INDEX_PATH = 'records/_index/records.jsonl';

/**
 * Configuration for IndexManager.
 */
export interface IndexManagerConfig {
  /** Optional trust filter shared with the live record store. */
  allowRecord?: (record: import('../store/types.js').RecordEnvelope, path: string, content: string) => boolean;
  catalogDefaults?: readonly RecordEnvelope[];
  /** Base directory for records (default: 'records') */
  baseDir?: string;
  cachePath?:string;
  /** Path for the index file (default: 'records/_index/records.jsonl') */
  indexPath?: string;
}

/**
 * Internal helper to build an IndexEntry from parsed record data.
 * Used by both repo-based and filesystem-based entry extraction.
 */
function buildIndexEntry(
  recordId: string,
  schemaId: string,
  content: string,
  filePath: string,
  payload: Record<string, unknown>,
  createdBy?: string,
  sourceHash?:string
): IndexEntry {
  // Extract links - handle both flat and nested formats
  // Build links object only with defined values (exactOptionalPropertyTypes)
  const rawStudyId = (payload.links as Record<string, unknown> | undefined)?.studyId 
    ?? payload.studyId;
  const rawExperimentId = (payload.links as Record<string, unknown> | undefined)?.experimentId 
    ?? payload.experimentId;
  const rawRunId = (payload.links as Record<string, unknown> | undefined)?.runId 
    ?? payload.runId;
  
  const hasLinks = rawStudyId || rawExperimentId || rawRunId;
  
  // Determine status
  let status: IndexEntry['status'] = 'draft';
  if (payload.status === 'inbox' || payload.status === 'filed' || payload.status === 'draft') {
    status = payload.status;
  } else if (rawRunId) {
    status = 'filed';
  } else if (filePath.includes('_inbox/')) {
    status = 'inbox';
  }
  
  // Compute content hash
  const hash = sourceHash??createHash('sha256').update(content).digest('hex').slice(0, 16);
  
  // Build entry with conditional properties (exactOptionalPropertyTypes)
  const kind = payload.kind as string | undefined;
  const title = (payload.title || payload.name || payload.label) as string | undefined;
  const createdAt = payload.createdAt as string | undefined;
  const updatedAt = payload.updatedAt as string | undefined;
  // Phase 12: capture artifactKind for artifact records so the tree
  // handler can attach typed artifact summaries without re-reading
  // each YAML payload.
  const artifactKind =
    kind === 'artifact' && typeof payload.artifactKind === 'string'
      ? (payload.artifactKind as string)
      : undefined;
  
  // Capture relationship edge fields so index queries can filter directly
  const sourceId = (payload.sourceId as string) ?? undefined;
  const sourceType = (payload.sourceType as string) ?? undefined;
  const targetId = (payload.targetId as string) ?? undefined;
  const targetType = (payload.targetType as string) ?? undefined;
  const verb = (payload.verb as string) ?? undefined;

  const claimRefId = (payload.claim_ref as {id?:string} | undefined)?.id;
  // Paper evidence carries excerpts. Its read access follows every cited paper.
  const knowledgeSources=knowledgeDependencyIds(payload);
  const paperSourceIds = kind==='evidence' ? paperEvidenceSources(payload) : kind==='record-revision' && (payload.snapshot as {kind?:string}|undefined)?.kind==='evidence' ? paperEvidenceSources(payload.snapshot) : undefined;

  // Capture projectIds[] for multi-project run linking
  const rawProjectIds = payload.projectIds;
  const projectIds = Array.isArray(rawProjectIds)
    ? (rawProjectIds as string[])
    : undefined;
  
  // Build links object conditionally
  const links: IndexEntry['links'] = hasLinks ? {
    ...(rawStudyId ? { studyId: rawStudyId as string } : {}),
    ...(rawExperimentId ? { experimentId: rawExperimentId as string } : {}),
    ...(rawRunId ? { runId: rawRunId as string } : {}),
  } : undefined;
  
  return {
    recordId,
    schemaId,
    ...(createdBy ? {createdBy} : {}),
    ...(typeof payload.sourceRecordId === 'string' ? {sourceRecordId:payload.sourceRecordId} : {}),
    status,
    path: filePath,
    hash,
    ...(kind !== undefined ? { kind } : {}),
    ...(artifactKind !== undefined ? { artifactKind } : {}),
    ...(title !== undefined ? { title } : {}),
    ...(links !== undefined ? { links } : {}),
    ...(createdAt !== undefined ? { createdAt } : {}),
    ...(updatedAt !== undefined ? { updatedAt } : {}),
    ...(sourceId !== undefined ? { sourceId } : {}),
    ...(sourceType !== undefined ? { sourceType } : {}),
    ...(claimRefId ? {claimRefId} : {}),
    ...(knowledgeSources.length ? {knowledgeSources} : {}),
    ...(paperSourceIds ? {paperSourceIds} : {}),
    ...(targetId !== undefined ? { targetId } : {}),
    ...(targetType !== undefined ? { targetType } : {}),
    ...(verb !== undefined ? { verb } : {}),
    ...(projectIds !== undefined ? { projectIds } : {}),
  };
}

/**
 * Convert an artifact `IndexEntry` into the lightweight tree summary
 * the Phase 12 Find tab consumes. studyId is always known (from the
 * containing node); experimentId is only set when the artifact is
 * scoped to a specific experiment (the parent run's experimentId for
 * run-scoped artifacts).
 */
function indexEntryToArtifactSummary(
  entry: IndexEntry,
  studyId: string,
  experimentId?: string,
): ArtifactSummaryEntry {
  return {
    recordId: entry.recordId,
    title: entry.title || entry.recordId,
    artifactKind: entry.artifactKind || 'unknown',
    studyId,
    path: entry.path,
    ...(experimentId !== undefined ? { experimentId } : {}),
    ...(entry.updatedAt !== undefined ? { updatedAt: entry.updatedAt } : {}),
  };
}

/**
 * IndexManager — Build and query the record index.
 */
export class IndexManager {
  private readonly catalog: IndexEntry[];
  private readonly repo: RepoAdapter;
  private readonly baseDir: string;
  private readonly indexPath: string;
  private readonly allowRecord: IndexManagerConfig['allowRecord'];
  
  // In-memory index cache
  private entries: Map<string, IndexEntry> = new Map();
  private loaded = false;
  private generation = 0;
  private readonly cache:MetadataCache|undefined;
  private metadataCommit:string|undefined;
  
  constructor(repo: RepoAdapter, config: IndexManagerConfig = {}) {
    this.repo = repo;
    this.allowRecord = config.allowRecord;
    this.catalog = (config.catalogDefaults ?? []).map(record => buildIndexEntry(
      record.recordId, record.schemaId, serializeRecord(record), 'catalog/' + record.recordId,
      record.payload as Record<string, unknown>,
    ));
    this.baseDir = config.baseDir || 'records';
    this.indexPath = config.indexPath || INDEX_PATH;
    this.cache=config.cachePath?new MetadataCache(config.cachePath):undefined;
    if(this.cache?.get('version')===metadataCacheVersion)for(const entry of this.cache.entries())this.entries.set(entry.recordId,entry);
  }
  
  private seedHash(dir?: string | null): string {
    // Bundled records change independently of the connected repository.
    const hash = createHash('sha256');
    if (dir) for (const path of this.recursiveYamlFiles(dir).sort()) {
      hash.update(path).update('\0').update(readFileSync(path)).update('\0');
    }
    return hash.digest('hex');
  }

  /**
   * Load the index from disk into memory.
   */
  async load(): Promise<RecordIndex | null> {
    // A cached JSONL file cannot attest the current contents of the worktree.
    if (this.allowRecord) return this.rebuild(undefined, false);
    if (this.cache && this.cache.get('seedHash') !== this.seedHash(resolveSeedRecordsDir())) {
      return this.rebuild();
    }
    const cached=this.cache?.snapshot();
    if(cached?.version===metadataCacheVersion){
      const snapshot=await this.repo.captureSnapshot?.();
      if(snapshot?.commit===cached.commit){
        this.entries=new Map(cached.entries.map(entry=>[entry.recordId,entry]));this.metadataCommit=cached.commit;
        this.loaded=true;return {version:INDEX_VERSION,generatedAt:new Date().toISOString(),entries:[...this.entries.values()]};
      }
    }
    if (this.repo.transactionCapabilities?.().atomicPublication) return this.rebuild();
    try {
      const file = await this.repo.getFile(this.indexPath);
      if (!file) {
        return null;
      }
      
      // Parse JSONL format
      const lines = file.content.split('\n').filter(line => line.trim());
      const entries: IndexEntry[] = [];
      
      for (const line of lines) {
        try {
          const entry = JSON.parse(line) as IndexEntry;
          entries.push(entry);
          this.entries.set(entry.recordId, entry);
        } catch {
          // Skip malformed lines
          console.warn('Skipping malformed index line:', line);
        }
      }
      
      this.loaded = true;
      
      return {
        version: INDEX_VERSION,
        generatedAt: new Date().toISOString(),
        entries,
      };
    } catch (error) {
      console.error('Failed to load index:', error);
      return null;
    }
  }
  
  /**
   * Rebuild the entire index by scanning all YAML files.
   * 
   * @param seedDir - Optional override for seed records directory path.
   *                  If not provided, will auto-detect using resolveSeedRecordsDir().
   */
  async rebuild(seedDir?: string | null, persist = true): Promise<RecordIndex> {
    console.log('Rebuilding record index...');
    
    const generation = this.generation;
    const snapshot = await this.repo.captureSnapshot?.();
    const rebuilt = new Map<string,IndexEntry>();
    const files = await this.repo.listFiles({
      directory: this.baseDir,
      pattern: '*.yaml',
      recursive: true,
    },snapshot);
    
    const entries: IndexEntry[] = [];
    
    for (const filePath of files) {
      // Skip the index directory itself
      if (filePath.includes('_index/') || filePath.endsWith('/workspace.yaml')) {
        continue;
      }
      
      const entry = await this.extractEntry(filePath,(await this.repo.getFile(filePath,snapshot))?.content);
      if (entry) {
        entries.push(entry);
        rebuilt.set(entry.recordId, entry);
      }
    }
    
    // Scan and merge seed records
    const resolvedSeedDir = seedDir ?? resolveSeedRecordsDir();
    if (resolvedSeedDir) {
      const seedFiles = this.recursiveYamlFiles(resolvedSeedDir);
      let seedCount = 0;
      
      for (const filePath of seedFiles) {
        try {
          const entry = await this.extractEntryFromContent(filePath);
          if (entry) {
            // Only add seed entry if no connected-lab record with same id exists
            if (!rebuilt.has(entry.recordId)) {
              entries.push(entry);
              rebuilt.set(entry.recordId, entry);
              seedCount++;
            }
          }
        } catch (error) {
          console.warn(`Failed to parse seed record ${filePath}:`, error);
          // Skip malformed seed records, continue with others
        }
      }
      
      console.log(`[index-manager] merged ${seedCount} seed records from ${resolvedSeedDir}`);
    } else {
      console.log('[index-manager] no seed records found');
    }
    
    if (generation !== this.generation) return {version:INDEX_VERSION,generatedAt:new Date().toISOString(),entries:[...this.entries.values()]};
    this.entries = rebuilt;
    this.generation++;
    this.loaded = true;
    
    // Save to disk
    this.cache?.replace(entries,snapshot?.commit,this.seedHash(resolvedSeedDir));
    this.metadataCommit=snapshot?.commit;
    if (persist) await this.save(entries);
    
    console.log(`Index rebuilt: ${entries.length} records`);
    
    return {
      version: INDEX_VERSION,
      generatedAt: new Date().toISOString(),
      entries,
    };
  }
  
  /**
   * Recursively find all YAML files in a directory.
   * Uses node:fs directly to avoid adding dependencies.
   */
  private recursiveYamlFiles(dir: string): string[] {
    const results: string[] = [];
    
    try {
      const items = readdirSync(dir);
      
      for (const item of items) {
        const fullPath = join(dir, item);
        const stat = statSync(fullPath);
        
        if (stat.isDirectory()) {
          // Recurse into subdirectories
          results.push(...this.recursiveYamlFiles(fullPath));
        } else if (extname(item) === '.yaml' || extname(item) === '.yml') {
          results.push(fullPath);
        }
      }
    } catch (error) {
      console.warn(`Failed to scan directory ${dir}:`, error);
    }
    
    return results;
  }
  
  /**
   * Extract an IndexEntry from a record file read from the filesystem.
   * This is used for seed records which are read directly from disk.
   * Reuses the extractEntry() logic by reading content first, then calling extractEntry().
   */
  private async extractEntryFromContent(filePath: string): Promise<IndexEntry | null> {
    try {
      const fileContent = readFileSync(filePath, 'utf-8');
      return await this.extractEntry(filePath, fileContent);
    } catch (error) {
      console.warn(`Failed to extract entry from ${filePath}:`, error);
      return null;
    }
  }
  
  /**
   * Extract an IndexEntry from a record file.
   * 
   * @param filePath - Path to the record file
   * @param content - Optional pre-fetched file content. If not provided, will read from repo.
   */
  private async extractEntry(filePath: string, content?: string): Promise<IndexEntry | null> {
    try {
      // If content not provided, read from repo
      const fileContent = content ?? (await this.repo.getFile(filePath))?.content;
      if (!fileContent) {
        return null;
      }
      
      const result = parseRecord(fileContent, filePath);
      if (!result.success || !result.envelope) {
        return null;
      }
      
      const { envelope } = result;
      if (this.allowRecord && !this.allowRecord(envelope, filePath, fileContent)) return null;
      const payload = envelope.payload as Record<string, unknown>;
      
      // schemaId is required in IndexEntry, provide default if missing
      const schemaId = envelope.schemaId ?? 'unknown';
      
      return buildIndexEntry(
        envelope.recordId,
        schemaId,
        fileContent,
        filePath,
        payload,
        envelope.meta?.createdBy
      );
    } catch (error) {
      console.warn(`Failed to extract entry from ${filePath}:`, error);
      return null;
    }
  }
  
  /**
   * Save the index to disk in JSONL format.
   */
  private async save(entries: IndexEntry[]): Promise<void> {
    if (this.repo.transactionCapabilities?.().atomicPublication) return; // Derived indexes never produce Git commits.
    // Sort by recordId for deterministic output
    const sorted = [...entries].sort((a, b) => a.recordId.localeCompare(b.recordId));
    
    // Convert to JSONL
    const content = sorted.map(e => JSON.stringify(e)).join('\n') + '\n';
    
    // Ensure directory exists and write file
    try {
      const exists = await this.repo.fileExists(this.indexPath);
      if (exists) {
        const file = await this.repo.getFile(this.indexPath);
        if (file) {
          await this.repo.updateFile({
            path: this.indexPath,
            content,
            sha: file.sha,
            message: 'Update record index',
          });
        }
      } else {
        await this.repo.createFile({
          path: this.indexPath,
          content,
          message: 'Create record index',
        });
      }
    } catch (error) {
      console.error('Failed to save index:', error);
    }
  }
  
  /** Apply a committed write set to the local cache without writing derived Git files. */
  applyCommittedBatch(batch: Pick<RecordWriteBatch,'upserts'|'deletes'> & {projectionCommit?:string;receipt?:RecordWriteBatch['receipt']}): void {
    requireOrdinaryBatch(batch.upserts);
    const entries = new Map(this.entries);
    for (const id of batch.deletes) entries.delete(id);
    for (const record of batch.upserts) {
      const path = record.meta?.path;
      if (!path) throw new Error('A projected record has no source path.');
      entries.set(record.recordId, buildIndexEntry(record.recordId, record.schemaId, record.meta?.contentSha?'':serializeRecord(record), path, record.payload as Record<string, unknown>, record.meta?.createdBy,record.meta?.contentSha));
    }
    this.entries = entries;
    this.cache?.apply(batch.upserts.map(record=>entries.get(record.recordId)!),batch.deletes,batch.receipt?{commit:batch.receipt.commit,baseCommit:batch.receipt.document.baseCommit}:undefined);
    this.generation++;
  }

  async readSnapshot():Promise<{entries:IndexEntry[];commit?:string}>{
    if(!this.loaded)await this.load();
    const cached=this.cache?.snapshot();
    if(cached?.version===metadataCacheVersion){
      this.entries=new Map(cached.entries.map(entry=>[entry.recordId,entry]));this.metadataCommit=cached.commit;
    }
    // Include defaults before authorization, without persisting them in the
    // repository index or shadowing an existing record in a warm cache.
    const entries = [...this.entries.values()];
    for (const entry of this.catalog) {
      if (!this.entries.has(entry.recordId)) entries.push(entry);
    }
    return {entries,...(this.metadataCommit?{commit:this.metadataCommit}:{})};
  }
  async isCurrent(expectedCommit=this.metadataCommit):Promise<boolean>{
    if(!this.cache)return true;
    const snapshot=await this.repo.captureSnapshot?.();
    return !snapshot||expectedCommit===snapshot.commit;
  }
  close():void{this.cache?.close();}

  /** Publish a nontransactional store notification to metadata only. */
  applySourceChanges(upserts:RecordEnvelope[],deletes:string[]):void {
    this.applyCommittedBatch({upserts,deletes});
  }

  /** Update a single entry in the legacy persisted index. */
  async updateEntry(entry: IndexEntry): Promise<void> {
    this.generation++;
    this.entries.set(entry.recordId, entry);
    
    // Save to disk
    await this.save(Array.from(this.entries.values()));
  }
  
  /**
   * Remove an entry from the index.
   */
  async removeEntry(recordId: string): Promise<void> {
    this.generation++;
    this.entries.delete(recordId);
    
    // Save to disk
    await this.save(Array.from(this.entries.values()));
  }
  
  /**
   * Get an entry by recordId.
   */
  async getByRecordId(recordId: string): Promise<IndexEntry | null> {
    if (!this.loaded) {
      await this.load();
    }
    await this.readSnapshot();
    return this.entries.get(recordId) ?? this.catalog.find(entry => entry.recordId === recordId) ?? null;
  }

  /**
   * Get all runs linked to a project (study), checking both studyId
   * (legacy singular link) and projectIds[] (new multi-project link).
   * Returns a flat list — no hierarchy.
   */
  getRunsForProject(studyId: string): IndexEntry[] {
    return Array.from(this.entries.values()).filter(e => {
      if (e.kind !== 'run') return false;
      // Check singular studyId (legacy/backward compat)
      if (e.links?.studyId === studyId) return true;
      // Check projectIds[] (new multi-project linking)
      if (e.projectIds?.includes(studyId)) return true;
      return false;
    });
  }

  /**
   * Query entries with filters.
   */
  async query(query: IndexQuery): Promise<IndexEntry[]> {
    if (!this.loaded) {
      await this.load();
    }
    
    let results = (await this.readSnapshot()).entries;
    
    if (query.kind) {
      results = results.filter(e => e.kind === query.kind);
    }
    
    if (query.schemaId) {
      results = results.filter(e => e.schemaId === query.schemaId);
    }
    
    if (query.status) {
      results = results.filter(e => e.status === query.status);
    }
    
    if (query.studyId) {
      results = results.filter(e => e.projectIds !== undefined
        ? e.projectIds.includes(query.studyId!)
        : e.links?.studyId === query.studyId);
    }
    
    if (query.experimentId) {
      results = results.filter(e => e.links?.experimentId === query.experimentId);
    }
    
    if (query.runId) {
      results = results.filter(e => e.links?.runId === query.runId);
    }
    
    if (query.titleContains) {
      const search = query.titleContains.toLowerCase();
      results = results.filter(e => e.title?.toLowerCase().includes(search));
    }
    
    return results;
  }
  
  /**
   * Get inbox records (status = inbox).
   */
  async getInbox(): Promise<IndexEntry[]> {
    return this.query({ status: 'inbox' });
  }
  
  /**
   * Get all records linked to a specific run.
   */
  async getByRunId(runId: string): Promise<IndexEntry[]> {
    return this.query({ runId });
  }
  
  /**
   * Search records by query string.
   * Searches across recordId, title, and kind.
   * Returns results sorted by relevance.
   */
  async search(searchQuery: string, limit = 50, allowedIds?:ReadonlySet<string> | ((entry: IndexEntry) => boolean)): Promise<IndexEntry[]> {
    if (!this.loaded) {
      await this.load();
    }
    
    if (!searchQuery || searchQuery.trim().length === 0) {
      return [];
    }
    
    await this.readSnapshot();
    const query = searchQuery.toLowerCase().trim();
    const terms = query.split(/\s+/).filter(t => t.length > 0);
    
    // Score each entry based on matches
    const scored: Array<{ entry: IndexEntry; score: number }> = [];
    
    for (const entry of this.entries.values()) {
      if (allowedIds && !(typeof allowedIds === "function" ? allowedIds(entry) : allowedIds.has(entry.recordId))) continue;
      let score = 0;
      
      // Check recordId (exact match is best)
      const recordIdLower = entry.recordId.toLowerCase();
      if (recordIdLower === query) {
        score += 100;
      } else if (recordIdLower.includes(query)) {
        score += 30;
      }
      
      // Check title
      const titleLower = (entry.title || '').toLowerCase();
      if (titleLower === query) {
        score += 80;
      } else if (titleLower.includes(query)) {
        score += 40;
      } else {
        // Check individual terms
        for (const term of terms) {
          if (titleLower.includes(term)) {
            score += 15;
          }
        }
      }
      
      // Check kind
      const kindLower = (entry.kind || '').toLowerCase();
      if (kindLower === query) {
        score += 20;
      } else if (kindLower.includes(query)) {
        score += 10;
      }
      
      // Check path (lower weight)
      if (entry.path.toLowerCase().includes(query)) {
        score += 5;
      }
      
      if (score > 0) {
        scored.push({ entry, score });
      }
    }
    
    // Sort by score descending and limit
    scored.sort((a, b) => b.score - a.score);
    
    return scored.slice(0, limit).map(s => s.entry);
  }
  
  /**
   * Build the study hierarchy tree.
   */
  async getStudyTree(allowedIds?:ReadonlySet<string>): Promise<StudyTreeNode[]> {
    if (!this.loaded) {
      await this.load();
    }

    const visible=(await this.query({})).filter(entry=>!allowedIds||allowedIds.has(entry.recordId));
    // Get all studies
    const studies = visible.filter(entry=>entry.kind==='study');

    // Get all experiments
    const experiments = visible.filter(entry=>entry.kind==='experiment');

    // Get all runs
    const runs = visible.filter(entry=>entry.kind==='run');

    // Phase 12: pre-bucket artifacts by their most-specific parent so we
    // emit each one exactly once on the correct tree node. A `links.runId`
    // wins over `links.experimentId` wins over `links.studyId`.
    const allArtifacts = visible.filter(entry=>entry.kind==='artifact');
    const artifactsByRun = new Map<string, IndexEntry[]>();
    const artifactsByExperiment = new Map<string, IndexEntry[]>();
    const artifactsByStudy = new Map<string, IndexEntry[]>();
    for (const a of allArtifacts) {
      if (a.links?.runId) {
        const arr = artifactsByRun.get(a.links.runId) ?? [];
        arr.push(a);
        artifactsByRun.set(a.links.runId, arr);
      } else if (a.links?.experimentId) {
        const arr = artifactsByExperiment.get(a.links.experimentId) ?? [];
        arr.push(a);
        artifactsByExperiment.set(a.links.experimentId, arr);
      } else {
        const projectIds = a.projectIds ?? (a.links?.studyId ? [a.links.studyId] : []);
        for (const projectId of projectIds) {
          const arr = artifactsByStudy.get(projectId) ?? [];
          arr.push(a);
          artifactsByStudy.set(projectId, arr);
        }
      }
      // Artifacts with no parent link at all are orphaned — Phase 12 tree
      // ignores them so the Find tab doesn't surface stray records. The
      // generic /records API can still list them for an admin workflow.
    }

    // Get all other records for counting
    const allEntries = visible;

    // Build tree
    const tree: StudyTreeNode[] = [];

    for (const study of studies) {
      // Get experiments for this study
      const studyExperiments = experiments.filter(
        e => e.links?.studyId === study.recordId
      );

      const experimentNodes: ExperimentTreeNode[] = [];

      // Shared run-node builder (DRY): used by the experiment loop and by
      // the study-level direct runs below. `experimentId` is only present
      // when the run nests under a specific experiment.
      const buildRunNode = (run: IndexEntry, experimentId?: string): RunTreeNode => {
        // Count records linked to this run
        const runRecords = allEntries.filter(
          e => e.links?.runId === run.recordId && e.kind !== 'run'
        );

        const counts = {
          eventGraphs: runRecords.filter(r => r.kind === 'event-graph' || r.schemaId.includes('event-graph')).length,
          plates: runRecords.filter(r => r.kind === 'plate' || r.schemaId.includes('plate')).length,
          contexts: runRecords.filter(r => r.kind === 'context' || r.schemaId.includes('context')).length,
          claims: runRecords.filter(r => r.kind === 'claim' || r.schemaId.includes('claim')).length,
          materials: runRecords.filter(r => r.kind === 'material' || r.schemaId.includes('material')).length,
          attachments: runRecords.filter(r => r.kind === 'attachment' || r.schemaId.includes('attachment')).length,
          other: 0,
        };
        counts.other = runRecords.length - Object.values(counts).reduce((a, b) => a + b, 0);

        const runArtifactSummaries = (artifactsByRun.get(run.recordId) ?? [])
          .map((a) => indexEntryToArtifactSummary(a, study.recordId, experimentId));

        return {
          recordId: run.recordId,
          title: run.title || run.recordId,
          path: run.path,
          studyId: study.recordId,
          ...(experimentId !== undefined ? { experimentId } : {}),
          recordCounts: counts,
          ...(runArtifactSummaries.length > 0
            ? { artifacts: runArtifactSummaries }
            : {}),
        };
      };

      for (const exp of studyExperiments) {
        // Get runs for this experiment
        const expRuns = runs.filter(
          r => r.links?.experimentId === exp.recordId
        );

        const runNodes: RunTreeNode[] = expRuns.map((run) => buildRunNode(run, exp.recordId));

        const expArtifactSummaries = (artifactsByExperiment.get(exp.recordId) ?? [])
          .map((a) => indexEntryToArtifactSummary(a, study.recordId, exp.recordId));

        experimentNodes.push({
          recordId: exp.recordId,
          title: exp.title || exp.recordId,
          path: exp.path,
          studyId: study.recordId,
          runs: runNodes,
          ...(expArtifactSummaries.length > 0
            ? { artifacts: expArtifactSummaries }
            : {}),
        });
      }

      // Runs linked to THIS study without an experiment (or via projectIds[]):
      // the schema makes experiment optional grouping, so the tree must not
      // require it to show a run. Runs already nested under one of this
      // study's experiments are NOT duplicated at study level.
      const experimentRunIds = new Set(
        experimentNodes.flatMap((exp) => exp.runs.map((r) => r.recordId)),
      );
      const directRuns = runs.filter((r) => {
        if (r.links?.experimentId) return false; // experiment-linked runs nest under the experiment
        if (experimentRunIds.has(r.recordId)) return false;
        return (
          r.links?.studyId === study.recordId
          || r.projectIds?.includes(study.recordId)
        );
      });
      const directRunNodes: RunTreeNode[] = directRuns.map((run) => buildRunNode(run));

      const studyArtifactSummaries = (artifactsByStudy.get(study.recordId) ?? [])
        .map((a) => indexEntryToArtifactSummary(a, study.recordId));
      const projectLinkedEntries = allEntries.filter(
        (entry) => entry.links?.studyId === study.recordId && entry.recordId !== study.recordId,
      );
      const protocols = projectLinkedEntries.filter((entry) => entry.kind === 'protocol');
      const localProtocols = projectLinkedEntries.filter((entry) => entry.kind === 'local-protocol');
      const plannedRuns = projectLinkedEntries.filter((entry) => entry.kind === 'planned-run');
      const inventory = projectLinkedEntries.filter((entry) =>
        entry.kind === 'aliquot' ||
        entry.kind === 'material-instance' ||
        entry.kind === 'labware-instance',
      );
      const hasProtocolLibrary = protocols.length > 0 || localProtocols.length > 0 || plannedRuns.length > 0 || inventory.length > 0;

      tree.push({
        recordId: study.recordId,
        title: study.title || study.recordId,
        path: study.path,
        experiments: experimentNodes,
        ...(directRunNodes.length > 0
          ? { runs: directRunNodes }
          : {}),
        ...(studyArtifactSummaries.length > 0
          ? { artifacts: studyArtifactSummaries }
          : {}),
        ...(hasProtocolLibrary
          ? { protocolLibrary: { protocols, localProtocols, plannedRuns, inventory } }
          : {}),
      });
    }

    return tree;
  }
  
  /**
   * Check if the index is loaded.
   */
  isLoaded(): boolean {
    return this.loaded;
  }
  
  /**
   * Get the number of entries in the index.
   */
  size(): number {
    return this.entries.size;
  }
}

/**
 * Create a new IndexManager instance.
 */
export function createIndexManager(
  repo: RepoAdapter,
  config?: IndexManagerConfig
): IndexManager {
  return new IndexManager(repo, config);
}
