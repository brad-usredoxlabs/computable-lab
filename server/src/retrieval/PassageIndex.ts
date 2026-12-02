import Database from 'better-sqlite3';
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
}
export interface IndexedPassage {
    manifestKey: string;
    citation: Citation;
}
/** Rebuildable private appliance cache. Source bytes and current ACLs remain authoritative. */
const searchableText = (value: string) => value.replace(/(?<![\p{L}\p{N}])[._-]+|[._-]+(?![\p{L}\p{N}])/gu, ' ');
export class PassageIndex {
    readonly db: Database.Database;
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
   CREATE VIRTUAL TABLE IF NOT EXISTS passage_fts USING fts5(text, tokenize="${policy.tokenizer}");`);
        // Creating and querying the actual virtual table qualifies FTS5, rather than guessing compile flags.
        this.db.prepare('SELECT rowid FROM passage_fts WHERE passage_fts MATCH ? LIMIT 1').all('"fts5-probe"');
        const fingerprint = contentHash(policy);
        if (this.state('policy') !== fingerprint) {
            this.db.exec('DELETE FROM passage_fts;DELETE FROM passages;DELETE FROM manifests;DELETE FROM current_sources;DELETE FROM jobs;');
            this.setState('policy', fingerprint);
        }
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
        this.db.transaction(() => {
            for (const row of this.db.prepare('SELECT id FROM passages WHERE manifest_key=?').all(manifest.key) as Array<{
                id: number;
            }>)
                this.db.prepare('DELETE FROM passage_fts WHERE rowid=?').run(row.id);
            this.db.prepare('DELETE FROM passages WHERE manifest_key=?').run(manifest.key);
            this.db.prepare('INSERT OR REPLACE INTO manifests VALUES (?,?,?)').run(manifest.key, manifest.recordId, JSON.stringify(manifest));
            for (const citation of citations) {
                const row = this.db.prepare('INSERT INTO passages(manifest_key,citation) VALUES (?,?)').run(manifest.key, JSON.stringify(citation));
                this.db.prepare('INSERT INTO passage_fts(rowid,text) VALUES (?,?)').run(row.lastInsertRowid, searchableText(citation.excerpt));
            }
            if (current)
                this.db.prepare('INSERT OR REPLACE INTO current_sources VALUES (?,?,?)').run(manifest.recordId, manifest.key, manifest.headerHash);
            this.setState('generation', String(Number(this.state('generation') ?? 0) + 1));
        })();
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
        const rows = this.db.prepare(`SELECT p.manifest_key,p.citation FROM passage_fts f JOIN passages p ON p.id=f.rowid JOIN allowed_manifests a ON a.key=p.manifest_key WHERE passage_fts MATCH ? LIMIT ?`).all(expression, this.policy.budgets.maxIndexBatchRows + 1) as Array<{
            manifest_key: string;
            citation: string;
        }>;
        this.lastSearchTruncated = rows.length > this.policy.budgets.maxIndexBatchRows;
        return rows.slice(0, this.policy.budgets.maxIndexBatchRows).map(row => { const citation: Citation = JSON.parse(row.citation), text = citation.excerpt.toLowerCase(); return { manifestKey: row.manifest_key, citation, score: tokens.reduce((n, t) => n + (text.includes(t.toLowerCase()) ? this.policy.ranking.token : 0), 0) + phrases.reduce((n, p) => n + (text.includes(p.toLowerCase()) ? this.policy.ranking.phrase : 0), 0) }; }).sort((a, b) => b.score - a.score || a.citation.id.localeCompare(b.citation.id)).slice(0, limit);
    }
    passages(keys: string[], limit: number): IndexedPassage[] { const result: IndexedPassage[] = []; for (const key of keys) {
        for (const row of this.db.prepare('SELECT citation FROM passages WHERE manifest_key=? ORDER BY id LIMIT ?').all(key, limit - result.length) as Array<{
            citation: string;
        }>)
            result.push({ manifestKey: key, citation: JSON.parse(row.citation) });
        if (result.length >= limit)
            break;
    } return result; }
    close() { this.db.close(); }
}
