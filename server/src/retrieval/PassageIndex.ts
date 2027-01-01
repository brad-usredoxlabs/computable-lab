import Database from 'better-sqlite3';
import { randomUUID } from 'node:crypto';
import { mkdirSync, chmodSync } from 'node:fs';
import { dirname } from 'node:path';
import { contentHash } from '../revisions/RecordRevisionService.js';
import type { Citation, Diagnostic, SourceVersion } from './types.js';
import type { PassagePolicy } from './policy.js';
export interface Manifest {
    key: string;
    recordId: string;
    adapterId: string;
    adapterVersion: string;
    extractorVersion: string;
    sourceHash: string;
    headerHash: string;
    version?: SourceVersion;
    state: 'ready' | 'failed';
    sourceState: string;
    diagnostic?: Diagnostic;
    /** Internal recovery marker for a deterministic budget failure (genuine
     * per-source ceiling violation or canonical maxSourceBytes rejection). A
     * rebuild retries it only when the source header or the indexing policy has
     * changed since the failure, so unchanged failures never loop. */
    permanent?: { headerHash: string; policy: string };
}
export interface IndexedPassage {
    manifestKey: string;
    citation: Citation;
}
// Keep both the lexical cut and the final graph merge in the same order.
// A citation ID incorporates the commit, so use it only after visible page ties.
type RankedPassage = IndexedPassage & { score: number };
export function comparePassages(a: RankedPassage, b: RankedPassage) {
    if (a.score !== b.score) return b.score - a.score;
    const left = a.citation.locator.anchor.pageNumber;
    const right = b.citation.locator.anchor.pageNumber;
    if (left !== right) return (left ?? Infinity) - (right ?? Infinity);
    if (left !== undefined && a.citation.excerpt !== b.citation.excerpt)
        return a.citation.excerpt < b.citation.excerpt ? -1 : 1;
    return a.citation.id.localeCompare(b.citation.id) || a.manifestKey.localeCompare(b.manifestKey);
}
/** Thrown when a projection tries to stage or abandon work for a manifest key it no
 * longer owns. A superseded attempt must never append to, publish over, or point
 * the generation at another attempt's work. */
export class SupersededAttempt extends Error {
    constructor(key: string) { super('Staging attempt superseded for ' + key); }
}
/** Thrown when a single staged citation cannot fit inside the configured write
 * byte bound. No oversized write is ever performed: the whole staging call is
 * refused before anything is written, so callers can surface an honest partial
 * `budget-exceeded` result instead of writing an oversized batch. */
export class StagedBudgetExceeded extends Error {
    constructor(key: string) { super('Staged citation exceeds the write byte bound for ' + key); }
}
/** An unexpected staging/publication/write failure. Unlike a deterministic source
 * failure this is NOT terminal: the caller must clean only the owned attempt,
 * preserve the prior visible generation, and leave the work queued for retry. */
export class TransientIndexFailure extends Error {
    constructor(key: string, cause: unknown) { super('Transient indexing failure for ' + key + ': ' + (cause instanceof Error ? cause.message : String(cause))); this.cause = cause; }
}
/** Staged-work accounting used to verify completeness before publication. */
export interface StagedExpectation {
    rows: number;
    bytes: number;
}
/** Rebuildable private appliance cache. Source bytes and current ACLs remain authoritative. */
const searchableText = (value: string) => value.replace(/(?<![\p{L}\p{N}])[._-]+|[._-]+(?![\p{L}\p{N}])/gu, ' ');
/** Serialized write size of staged citations, matching the per-row `bytes` column. */
export const stagedBytes = (citations: Citation[]) => citations.reduce((total, citation) => total + Buffer.byteLength(JSON.stringify(citation), 'utf8'), 0);
export class PassageIndex {
    readonly db: Database.Database;
    private readonly writer = process.pid + ':' + randomUUID() + ':';
    lastSearchTruncated = false;
    constructor(path: string, readonly policy: PassagePolicy) {
        if (path !== ':memory:')
            mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
        this.db = new Database(path);
        if (path !== ':memory:')
            chmodSync(path, 0o600);
        this.db.pragma('journal_mode = WAL');
        this.db.pragma('busy_timeout = 5000');
        this.db.pragma(`cache_size = -${policy.budgets.maxIndexMemoryMb * 1024}`);
        this.db.exec(`CREATE TABLE IF NOT EXISTS manifests(key TEXT PRIMARY KEY,record_id TEXT NOT NULL,json TEXT NOT NULL);
   CREATE TABLE IF NOT EXISTS current_sources(record_id TEXT PRIMARY KEY,manifest_key TEXT NOT NULL,header_hash TEXT NOT NULL);
   CREATE TABLE IF NOT EXISTS jobs(record_id TEXT PRIMARY KEY,sequence INTEGER NOT NULL);
   CREATE TABLE IF NOT EXISTS state(key TEXT PRIMARY KEY,value TEXT NOT NULL);
   CREATE TABLE IF NOT EXISTS passages(id INTEGER PRIMARY KEY,manifest_key TEXT NOT NULL,citation TEXT NOT NULL);
   CREATE INDEX IF NOT EXISTS passage_manifest ON passages(manifest_key);
   CREATE TABLE IF NOT EXISTS staging_passages(id INTEGER PRIMARY KEY,attempt TEXT NOT NULL,manifest_key TEXT NOT NULL,record_id TEXT NOT NULL,citation TEXT NOT NULL,bytes INTEGER NOT NULL);
   CREATE INDEX IF NOT EXISTS staging_manifest ON staging_passages(manifest_key);
   CREATE TABLE IF NOT EXISTS index_attempts(key TEXT PRIMARY KEY,attempt TEXT NOT NULL,record_id TEXT NOT NULL);
   CREATE VIRTUAL TABLE IF NOT EXISTS literal_fts USING fts5(text, tokenize="trigram case_sensitive 1");
   CREATE VIRTUAL TABLE IF NOT EXISTS passage_fts USING fts5(text, tokenize="${policy.tokenizer}");`);
        // Migration: a staging table from before attempt ownership carries no attempt
        // identity, so every row in it is abandoned work by definition. Replace it.
        const stagingColumns = this.db.prepare('PRAGMA table_info(staging_passages)').all() as Array<{ name: string }>;
        if (stagingColumns.length && !stagingColumns.some(column => column.name === 'attempt')) {
            this.db.exec('DROP TABLE staging_passages;');
            this.db.exec('CREATE TABLE staging_passages(id INTEGER PRIMARY KEY,attempt TEXT NOT NULL,manifest_key TEXT NOT NULL,record_id TEXT NOT NULL,citation TEXT NOT NULL,bytes INTEGER NOT NULL);');
            this.db.exec('CREATE INDEX IF NOT EXISTS staging_manifest ON staging_passages(manifest_key);');
        }
        // Creating and querying the actual virtual table qualifies FTS5, rather than guessing compile flags.
        this.db.prepare('SELECT rowid FROM passage_fts WHERE passage_fts MATCH ? LIMIT 1').all('"fts5-probe"');
        // An FTS5 table's tokenizer is fixed at CREATE time and cannot be changed in
        // place: `CREATE VIRTUAL TABLE IF NOT EXISTS` leaves an existing table on
        // its original tokenizer. When the active tokenizer differs from the one
        // recorded at build time, DROP and recreate the virtual table under the
        // active tokenizer and rebuild its CONTENT from live passages. Historical
        // manifests, passages, citations and stable citation IDs are all retained;
        // only the derived search index is regenerated. The recorded tokenizer is
        // updated only after the rebuild completes, so a crash mid-rebuild simply
        // repeats the (idempotent) rebuild on next open.
        const recordedTokenizer = this.state('fts_tokenizer');
        if (recordedTokenizer !== policy.tokenizer || !this.state('literal_v1')) {
            this.db.exec('DROP TABLE passage_fts;');
            this.db.exec(`CREATE VIRTUAL TABLE passage_fts USING fts5(text, tokenize="${policy.tokenizer}");`);
            this.rebuildFtsContent();
            this.setState('literal_v1', '1');
        }
        this.setState('fts_tokenizer', policy.tokenizer);
        const fingerprint = contentHash(policy);
        if (this.state('policy') !== fingerprint) {
            // A policy change invalidates the CURRENT generation only: historical
            // manifests and citations are retained so earlier generations remain
            // resolvable, and the next reconciliation re-projects every eligible
            // source under the new policy through the normal job queue.
            this.db.exec('DELETE FROM current_sources;DELETE FROM jobs;');
            this.setState('policy', fingerprint);
        }
        // This local SQLite store can have multiple connections. Reclaim
        // legacy attempts and dead processes only. A reused PID delays cleanup
        // until the next beginAttempt for the same immutable key.
        this.cleanupAttempts(false);
    }
    private cleanupAttempts(closing: boolean) {
        const owners = this.db.prepare('SELECT key,attempt FROM index_attempts').all() as Array<{key:string;attempt:string}>;
        for (const {key,attempt} of owners) {
            if (closing) {
                if (attempt.startsWith(this.writer)) this.discard(key, attempt);
                continue;
            }
            const pid = Number(attempt.split(':',1)[0]);
            if (Number.isSafeInteger(pid) && pid > 0 && pid <= 2147483647) {
                try {
                    process.kill(pid, 0);
                    continue;
                } catch (error) {
                    if ((error as NodeJS.ErrnoException).code !== 'ESRCH') continue;
                }
            }
            this.discard(key, attempt);
        }
        this.db.prepare(`DELETE FROM staging_passages WHERE NOT EXISTS (
            SELECT 1 FROM index_attempts a WHERE a.key=staging_passages.manifest_key
            AND a.attempt=staging_passages.attempt)`).run();
    }
    /** Regenerate the derived FTS content under the active tokenizer from live
     * passages, in bounded keyset pages. Manifests, passages and citation IDs are
     * never modified: only the derived search index is rebuilt. Idempotent. */
    private rebuildFtsContent() {
        const pageSize = this.policy.budgets.maxIndexBatchRows;
        this.db.transaction(() => {
            const literal = this.db.prepare('INSERT INTO literal_fts(rowid,text) VALUES (?,?)');
            this.db.exec('DELETE FROM passage_fts; DELETE FROM literal_fts;');
            const selectPage = this.db.prepare('SELECT id,citation FROM passages WHERE id>? ORDER BY id LIMIT ?');
            const insert = this.db.prepare('INSERT INTO passage_fts(rowid,text) VALUES (?,?)');
            let cursor = 0;
            for (;;) {
                const page = selectPage.all(cursor, pageSize) as Array<{ id: number; citation: string }>;
                if (!page.length)
                    break;
                for (const row of page) {
                    const excerpt = JSON.parse(row.citation).excerpt;
                    insert.run(row.id, searchableText(excerpt));
                    literal.run(row.id, excerpt.toLowerCase());
                    cursor = row.id;
                }
            }
        })();
    }
    state(key: string): string | undefined { return (this.db.prepare('SELECT value FROM state WHERE key=?').get(key) as {
        value: string;
    } | undefined)?.value; }
    setState(key: string, value: string) { this.db.prepare('INSERT OR REPLACE INTO state VALUES (?,?)').run(key, value); }
    enqueue(ids: string[]) { this.db.transaction(() => { for (const id of ids)
        this.db.prepare('INSERT INTO jobs VALUES (?,1) ON CONFLICT(record_id) DO UPDATE SET sequence=sequence+1').run(id); })(); }
    jobs(limit: number) { return this.db.prepare('SELECT record_id,sequence FROM jobs ORDER BY record_id LIMIT ?').all(limit) as Array<{
        record_id: string;
        sequence: number;
    }>; }
    acknowledge(id: string, sequence: number) { this.db.prepare('DELETE FROM jobs WHERE record_id=? AND sequence=?').run(id, sequence); }
    removeCurrent(id: string) { this.db.prepare('DELETE FROM current_sources WHERE record_id=?').run(id); }
    current() { return this.db.prepare('SELECT record_id,manifest_key,header_hash FROM current_sources').all() as Array<{
        record_id: string;
        manifest_key: string;
        header_hash: string;
    }>; }
    manifest(key: string): Manifest | undefined { const row = this.db.prepare('SELECT json FROM manifests WHERE key=?').get(key) as {
        json: string;
    } | undefined; return row ? JSON.parse(row.json) : undefined; }
    put(manifest: Manifest, citations: Citation[], current = false) {
        const attempt = this.beginAttempt(manifest.key, manifest.recordId);
        try {
            this.stage(manifest.key, attempt, manifest.recordId, citations);
        }
        catch (error) {
            // A refused or failed staging writes nothing durable: discard this
            // attempt's rows AND registration so no orphan work survives. Only our
            // own attempt is ever removed.
            this.discard(manifest.key, attempt);
            throw error;
        }
        // Publication failure after staging is transient for the caller: discard
        // this attempt's rows AND registration so no orphan staging or attempt
        // row survives, keep the prior visible generation and pointer untouched,
        // and rethrow so the queued work retries. Only our own attempt is removed.
        try {
            this.publish(manifest, attempt, { rows: citations.length, bytes: stagedBytes(citations) }, current);
        }
        catch (error) {
            this.discard(manifest.key, attempt);
            throw error;
        }
    }
    /** Register a new projection attempt for a manifest key and return its identity.
     * Only the registered attempt may stage or publish for that key. A newer attempt
     * supersedes earlier ones for the same key; their staged rows are abandoned work
     * (same key means the same immutable version and policy) and are discarded here,
     * so a retry replaces abandoned staging instead of duplicating or appending to
     * it. Runs in one short synchronous transaction; never called across an await. */
    beginAttempt(key: string, recordId: string): string {
        const attempt = this.writer + randomUUID();
        this.db.transaction(() => {
            this.db.prepare('DELETE FROM staging_passages WHERE manifest_key=?').run(key);
            this.db.prepare('INSERT OR REPLACE INTO index_attempts VALUES (?,?,?)').run(key, attempt, recordId);
        })();
        return attempt;
    }
    private ownedAttempt(key: string, attempt: string) {
        const owner = this.db.prepare('SELECT attempt FROM index_attempts WHERE key=?').get(key) as { attempt: string } | undefined;
        if (!owner || owner.attempt !== attempt)
            throw new SupersededAttempt(key);
    }
    /** Append citations for an owned attempt in write batches bounded by BOTH
     * `maxIndexBatchRows` and `maxIndexBatchBytes`: a batch is flushed before a
     * citation would push it past either bound, so no staged batch ever exceeds
     * them. A single citation larger than the byte bound throws
     * `StagedBudgetExceeded` and is refused before anything is written. Staged
     * rows are invisible to search and to readers: they only become live in
     * `publish`. A superseded attempt throws `SupersededAttempt` and writes
     * nothing. Each bounded batch commits in its own short synchronous
     * transaction; never called from async context. */
    stage(key: string, attempt: string, recordId: string, citations: Citation[]) {
        // Serialize once: the same serialized value and byte size feed the per-row
        // `bytes` column, the per-batch bound and the publication completeness
        // check, so the documented byte accounting stays consistent everywhere.
        const rows = citations.map(citation => { const value = JSON.stringify(citation); return { value, bytes: Buffer.byteLength(value, 'utf8') }; });
        // A single citation larger than the byte bound can never fit any batch:
        // refuse the whole call before anything is written, so callers surface an
        // honest partial `budget-exceeded` result instead of an oversized write.
        if (rows.some(row => row.bytes > this.policy.budgets.maxIndexBatchBytes))
            throw new StagedBudgetExceeded(key);
        // Also check under each batch lock in case another connection takes over.
        this.ownedAttempt(key, attempt);
        const insert = this.db.prepare('INSERT INTO staging_passages(attempt,manifest_key,record_id,citation,bytes) VALUES (?,?,?,?,?)');
        let batch: typeof rows = [], batchBytes = 0;
        const flush = () => {
            if (!batch.length)
                return;
            const toWrite = batch;
            batch = [];
            batchBytes = 0;
            // Every write batch commits in its own transaction bounded by BOTH
            // maxIndexBatchRows and maxIndexBatchBytes: no single staging write
            // ever exceeds either bound, however large the input array is.
            this.db.transaction(() => {
                this.ownedAttempt(key, attempt);
                for (const row of toWrite)
                    insert.run(attempt, key, recordId, row.value, row.bytes);
            }).immediate();
        };
        for (const row of rows) {
            if (batch.length && (batch.length >= this.policy.budgets.maxIndexBatchRows || batchBytes + row.bytes > this.policy.budgets.maxIndexBatchBytes))
                flush();
            batch.push(row);
            batchBytes += row.bytes;
        }
        flush();
    }
    /** Abandon one attempt's staged rows without touching live history, other
     * attempts, or the attempt registration (so the attempt can still publish an
     * empty failed manifest). A superseded attempt is already cleaned up and is a
     * no-op. */
    abandon(key: string, attempt: string) {
        this.db.prepare('DELETE FROM staging_passages WHERE manifest_key=? AND attempt=?').run(key, attempt);
    }
    /** Discard one attempt completely — staged rows AND registration. Used when a
     * transient failure means the attempt will never publish: the owned attempt is
     * cleaned, the prior visible generation is untouched, and no orphan staging or
     * attempt rows survive. A superseded attempt is already cleaned up and this is
     * a no-op. */
    discard(key: string, attempt: string) {
        this.db.transaction(() => {
            this.db.prepare('DELETE FROM staging_passages WHERE manifest_key=? AND attempt=?').run(key, attempt);
            this.db.prepare('DELETE FROM index_attempts WHERE key=? AND attempt=?').run(key, attempt);
        })();
    }
    /** Conditional atomic publication. One transaction verifies that `attempt` is
     * still the registered owner of the manifest key and that the staged rows match
     * the expected row/byte completeness, then moves the staged rows into live
     * passages + FTS, replaces the manifest, optionally points `current_sources` at
     * this manifest and bumps the generation. A superseded attempt writes nothing,
     * moves no pointer and bumps no generation, and returns false. Staged rows are
     * iterated, never collected, so publication allocation stays bounded. Failed
     * manifests publish with zero staged rows. */
    publish(manifest: Manifest, attempt: string, expected: StagedExpectation, current = false): boolean {
        return this.db.transaction(() => {
            const owner = this.db.prepare('SELECT attempt FROM index_attempts WHERE key=?').get(manifest.key) as { attempt: string } | undefined;
            if (!owner || owner.attempt !== attempt)
                return false;
            const staged = this.db.prepare('SELECT COUNT(*) AS rows, COALESCE(SUM(bytes),0) AS bytes FROM staging_passages WHERE manifest_key=? AND attempt=?').get(manifest.key, attempt) as { rows: number; bytes: number };
            if (staged.rows !== expected.rows || staged.bytes !== expected.bytes)
                throw new Error('Incomplete staging attempt for ' + manifest.key);
            const priorState = this.manifest(manifest.key)?.state;
            const literal = this.db.prepare('INSERT INTO literal_fts(rowid,text) VALUES (?,?)');
            this.db.prepare('DELETE FROM passage_fts WHERE rowid IN (SELECT id FROM passages WHERE manifest_key=?)').run(manifest.key);
            this.db.prepare('DELETE FROM literal_fts WHERE rowid IN (SELECT id FROM passages WHERE manifest_key=?)').run(manifest.key);
            this.db.prepare('DELETE FROM passages WHERE manifest_key=?').run(manifest.key);
            this.db.prepare('INSERT OR REPLACE INTO manifests VALUES (?,?,?)').run(manifest.key, manifest.recordId, JSON.stringify(manifest));
            const insert = this.db.prepare('INSERT INTO passages(manifest_key,citation) VALUES (?,?)');
            const fts = this.db.prepare('INSERT INTO passage_fts(rowid,text) VALUES (?,?)');
            const selectPage = this.db.prepare('SELECT id,citation FROM staging_passages WHERE manifest_key=? AND attempt=? AND id>? ORDER BY id LIMIT ?');
            // Staged rows move in keyset-paged batches: allocation stays bounded by the
            // write batch size instead of collecting the whole source. The pages are
            // read with fully-consumed statements rather than `.iterate()`, because
            // better-sqlite3 forbids executing write statements on the same connection
            // while an iterator from another statement is active (SQLITE_BUSY).
            // Pages respect BOTH write bounds: the row bound caps the page size, and
            // the byte bound shrinks it further using the LARGEST staged row size,
            // so every page — and the write batch it moves — stays within
            // maxIndexBatchBytes for ANY mix of row sizes. A single row larger than
            // the bound cannot exist under a consistent policy (stage() refuses
            // oversized citations); the max(1, …) floor keeps progress possible.
            const maxRowBytes = Math.max(1, (this.db.prepare('SELECT COALESCE(MAX(bytes),1) AS n FROM staging_passages WHERE manifest_key=? AND attempt=?').get(manifest.key, attempt) as { n: number }).n);
            const pageSize = Math.max(1, Math.min(this.policy.budgets.maxIndexBatchRows, Math.floor(this.policy.budgets.maxIndexBatchBytes / maxRowBytes)));
            let cursor = 0;
            for (;;) {
                const page = selectPage.all(manifest.key, attempt, cursor, pageSize) as Array<{ id: number; citation: string }>;
                if (!page.length)
                    break;
                for (const row of page) {
                    const inserted = insert.run(manifest.key, row.citation);
                    const excerpt = JSON.parse(row.citation).excerpt;
                    fts.run(inserted.lastInsertRowid, searchableText(excerpt));
                    literal.run(inserted.lastInsertRowid, excerpt.toLowerCase());
                    cursor = row.id;
                }
            }
            // Only this attempt's rows may be published; any other rows left under
            // the key belong to superseded attempts and are abandoned work.
            this.db.prepare('DELETE FROM staging_passages WHERE manifest_key=?').run(manifest.key);
            this.db.prepare('DELETE FROM index_attempts WHERE key=?').run(manifest.key);
            // The generation moves ONLY when the visible current generation changes:
            // non-current publications, failed manifests that do not take the
            // pointer, superseded attempts and re-publication of the manifest a
            // record already points at all leave search cursors valid.
            if (current) {
                const previous = this.db.prepare('SELECT manifest_key FROM current_sources WHERE record_id=?').get(manifest.recordId) as { manifest_key: string } | undefined;
                this.db.prepare('INSERT OR REPLACE INTO current_sources VALUES (?,?,?)').run(manifest.recordId, manifest.key, manifest.headerHash);
                if (!previous || previous.manifest_key !== manifest.key || priorState !== manifest.state)
                    this.setState('generation', String(Number(this.state('generation') ?? 0) + 1));
            }
            return true;
        }).immediate();
    }
    /** Permission/version candidates are fixed before scoring. No global BM25/document frequencies. */
    search(keys: string[], query: string, limit: number): Array<IndexedPassage & {
        score: number;
    }> {
        this.lastSearchTruncated = false;
        const tokens = query.match(/[\p{L}\p{N}_]+(?:[.\-][\p{L}\p{N}_]+)*/gu) ?? [];
        if (!tokens.length)
            return [];
        const phrases = [...query.matchAll(/"([^"]+)"/g)].map(m => m[1]!);
        const remaining = query.replace(/"[^"]*"/g, ' ').match(/[\p{L}\p{N}_]+(?:[.\-][\p{L}\p{N}_]+)*/gu) ?? [];
        const expression = [...phrases, ...remaining].map(searchableText).map(s => '"' + s.replace(/"/g, '""') + '"').join(' AND ');
        // Temporary allowed keys are populated and consumed synchronously, with no awaits/shared request state.
        this.db.exec('CREATE TEMP TABLE IF NOT EXISTS allowed_manifests(key TEXT PRIMARY KEY);DELETE FROM allowed_manifests;');
        const allow = this.db.prepare('INSERT OR IGNORE INTO allowed_manifests VALUES (?)');
        this.db.transaction(() => keys.forEach(k => allow.run(k)))();
        const budget = this.policy.budgets.maxIndexBatchRows;
        type Row = { rowid: number; manifest_key: string; citation: string };
        // Bound materialization to three windows. Always intersect literal matches
        // with the original FTS expression and the reader's authorized manifests.
        const read = (reverse: boolean, literal?: string, byPage = false) => this.db.prepare(`
            SELECT f.rowid,p.manifest_key,p.citation
            FROM ${literal ? 'literal_fts l CROSS JOIN passage_fts f ON f.rowid=l.rowid' : 'passage_fts f'}
            JOIN passages p ON p.id=f.rowid
            JOIN allowed_manifests a ON a.key=p.manifest_key
            WHERE passage_fts MATCH ? ${literal ? 'AND literal_fts MATCH ?' : ''}
            ORDER BY ${byPage ? `json_extract(p.citation,'$.locator.anchor.pageNumber') IS NULL,
                json_extract(p.citation,'$.locator.anchor.pageNumber'),json_extract(p.citation,'$.excerpt'),` : ''}
                f.rowid ${reverse ? 'DESC' : 'ASC'} LIMIT ?`)
            .all(expression, ...(literal ? [literal] : []), budget + 1) as Row[];
        const first = read(false);
        this.lastSearchTruncated = first.length > budget;
        const rows = new Map(first.map(row => [row.rowid, row]));
        if (this.lastSearchTruncated) {
            for (const row of read(true)) rows.set(row.rowid, row);
            const literal = phrases.map(p => p.toLowerCase()).filter(p => [...p].length >= 3)
                .map(p => '"' + p.replace(/"/g, '""') + '"').join(' AND ');
            // Disjoint windows can omit entire manuals. Use the bounded third
            // fetch for early pages across the authorized matches, retaining the
            // literal filter when supplied. Avoid a SQL sort on ordinary searches.
            if (rows.size === 2 * (budget + 1))
                for (const row of read(false, literal || undefined, true)) rows.set(row.rowid, row);
        }
        const weights = [...tokens.map(t => [t.toLowerCase(), this.policy.ranking.token] as const),
            ...phrases.map(p => [p.toLowerCase(), this.policy.ranking.phrase] as const)];
        return [...rows.values()].map(row => {
            const citation: Citation = JSON.parse(row.citation);
            const text = citation.excerpt.toLowerCase();
            const score = weights.reduce((sum, [term, weight]) => sum + (text.includes(term) ? weight : 0), 0);
            return { manifestKey: row.manifest_key, citation, score };
        }).sort(comparePassages).slice(0, Math.min(budget, limit));
    }
    passages(keys: string[], limit: number): IndexedPassage[] { const result: IndexedPassage[] = []; for (const key of keys) {
        for (const row of this.db.prepare('SELECT citation FROM passages WHERE manifest_key=? ORDER BY id LIMIT ?').all(key, limit - result.length) as Array<{
            citation: string;
        }>)
            result.push({ manifestKey: key, citation: JSON.parse(row.citation) });
        if (result.length >= limit)
            break;
    } return result; }
    close() {
        if (!this.db.open) return;
        try { this.cleanupAttempts(true); } finally { this.db.close(); }
    }
}
