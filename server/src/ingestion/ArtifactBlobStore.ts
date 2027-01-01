/**
 * ArtifactBlobStore — writes ingestion artifact bytes through the configured
 * storage device provider. Every write creates a data-reference record so the
 * bytes are findable from git without scanning the device.
 *
 * The legacy filesystem path is preserved in LegacyArtifactBlobStore for reading
 * pre-existing on-disk blobs (do NOT migrate or delete them). Production code
 * constructs ArtifactBlobStore with the StorageService (device resolved lazily)
 * + recorder.
 */
import { createHash } from 'node:crypto';
import { Readable } from 'node:stream';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { StorageError, type StorageProvider } from '../storage/types.js';
import type { StorageService } from '../storage/StorageService.js';
import type { RecordStore } from '../store/types.js';

const DATA_REF_SCHEMA = 'https://computable-lab.com/schema/computable-lab/data-reference.schema.yaml';

/**
 * Reduce an input to ONE safe path segment. Separators and spaces collapse to
 * '-', dot runs collapse to one dot (so '..' never survives), and leading or
 * trailing dots/hyphens are stripped (so '.' and '..' cannot be a whole
 * segment). An empty result falls back so the segment is always present.
 */
function safeSegment(value: string, fallback = 'artifact'): string {
  const segment = value
    .replace(/[^a-zA-Z0-9._-]+/g, '-')
    .replace(/\.{2,}/g, '.')
    .replace(/^[.-]+|[.-]+$/g, '');
  return segment || fallback;
}

/** A prefix is a single device-relative segment, validated once at construction. */
function assertPrefix(prefix: string): void {
  if (prefix.length === 0 || prefix === '.' || prefix === '..' || /[/\\]/.test(prefix)) {
    throw new Error(`ArtifactBlobStore prefix must be a single non-empty path segment, got '${prefix}'`);
  }
}

function formatForPath(path: string): string {
  const m = /\.([a-zA-Z0-9]+)$/.exec(path);
  return m ? m[1]!.toLowerCase() : 'bin';
}

/** Callback that persists a data-reference record after bytes are written. */
export interface ArtifactBlobStoreRecorder {
  (input: {
    artifactId: string;
    deviceId: string;
    path: string;
    contentHash: string;
    sizeBytes: number;
    fileName: string;
  }): Promise<{ drefId: string }>;
}

export interface ArtifactBlobStoreResult {
  /** Device-relative path (no leading /, no ..) */
  storedPath: string;
  /** sha256 hex digest */
  sha256: string;
  /** Byte length */
  sizeBytes: number;
  /** Data-reference record id (e.g. DREF-000001) */
  drefId: string;
}

class PaperIntegrityError extends Error {}

export class ArtifactBlobStore {
  constructor(
    private readonly storage: StorageService,
    private readonly prefix: string,
    private readonly recorder: ArtifactBlobStoreRecorder,
    private readonly legacy?: LegacyArtifactBlobStore,
  ) {
    assertPrefix(prefix);
  }

  /**
   * Resolve the default device LAZILY (inside save()/loadBase64()). Boot must
   * never depend on a storage device being configured: DEFAULT_APP_CONFIG has
   * `storageDevices: []`, so an eager resolve threw MISSING_CONFIG from
   * createServer and broke every suite that boots the server.
   */
  private resolveDevice(): { provider: StorageProvider; deviceId: string } {
    const deviceId = this.storage.defaultDeviceId();
    return { provider: this.storage.getProvider(deviceId), deviceId };
  }

  async save(args: {
    artifactId: string;
    fileName?: string;
    contentBase64: string;
  }): Promise<ArtifactBlobStoreResult> {
    const { provider, deviceId } = this.resolveDevice();
    const fileName = safeSegment(args.fileName ?? `${args.artifactId}.bin`, 'artifact.bin');
    const storedPath = join(this.prefix, safeSegment(args.artifactId), fileName);
    const buffer = Buffer.from(args.contentBase64, 'base64');
    const sha256 = createHash('sha256').update(buffer).digest('hex');

    // Write bytes to the storage device — NOT into the worktree
    await provider.write(storedPath, Readable.from(buffer));

    // Create data-reference record so the bytes are findable from git
    const { drefId } = await this.recorder({
      artifactId: args.artifactId,
      deviceId,
      path: storedPath,
      contentHash: sha256,
      sizeBytes: buffer.byteLength,
      fileName,
    });

    return { storedPath, sha256, sizeBytes: buffer.byteLength, drefId };
  }

  /** Paper revisions are the durable byte references. Derive the key internally,
   * so an HTTP caller cannot substitute another user's path or the current default device. */
  async retainPaper(owner: string, bytes: Buffer): Promise<{deviceId: string; sha256: string}> {
    const deviceId = this.storage.defaultDeviceId();
    const sha256 = createHash('sha256').update(bytes).digest('hex');
    const file = this.storage.paperFile(deviceId, owner, sha256);
    try {
      await this.readPaper(owner, deviceId, sha256, bytes.length);
    } catch (error) {
      if (!(error instanceof PaperIntegrityError || (error instanceof StorageError && error.code === 'NOT_FOUND'))) throw error;
      await file.write(Readable.from(bytes));
      await this.readPaper(owner, deviceId, sha256, bytes.length);
    }
    return {deviceId, sha256};
  }

  async readPaper(owner: string, deviceId: string, sha256: string, maxBytes: number): Promise<Buffer> {
    const stream = await this.storage.paperFile(deviceId, owner, sha256).read();
    const chunks: Buffer[] = [];
    let length = 0;
    for await (const chunk of stream) {
      const bytes = Buffer.from(chunk);
      length += bytes.length;
      if (length > maxBytes) throw new PaperIntegrityError('Stored PDF exceeds the size limit.');
      chunks.push(bytes);
    }
    const bytes = Buffer.concat(chunks, length);
    if (createHash('sha256').update(bytes).digest('hex') !== sha256) throw new PaperIntegrityError('Stored PDF digest mismatch.');
    return bytes;
  }

  async loadBase64(storedPath: string): Promise<string> {
    try {
      const { provider } = this.resolveDevice();
      const stream = await provider.read(storedPath);
      const chunks: Buffer[] = [];
      for await (const chunk of stream as AsyncIterable<Buffer>) {
        chunks.push(Buffer.from(chunk));
      }
      return Buffer.concat(chunks).toString('base64');
    } catch (err) {
      const code = err instanceof StorageError ? err.code : undefined;
      // READ-ONLY fall-through for pre-migration on-disk blobs. Never a write
      // fallback, and never masks a non-missing error (ACCESS_DENIED, IO...).
      if (this.legacy && (code === 'NOT_FOUND' || code === 'MISSING_CONFIG')) {
        try {
          return await this.legacy.loadBase64(storedPath);
        } catch {
          // Legacy copy absent too — surface the original typed error.
        }
      }
      throw err;
    }
  }
}

/**
 * Legacy filesystem-based blob store — kept for backward compatibility with
 * pre-existing on-disk blobs. NOT used in production.
 */
export class LegacyArtifactBlobStore {
  constructor(
    private readonly workspaceRoot: string,
    private readonly storageRootRelative: string,
  ) {}

  private absolutePath(relativePath: string): string {
    return join(this.workspaceRoot, relativePath);
  }

  async save(args: {
    artifactId: string;
    fileName?: string;
    contentBase64: string;
  }): Promise<{ storedPath: string; sha256: string; sizeBytes: number }> {
    const fileName = safeSegment(args.fileName ?? `${args.artifactId}.bin`, 'artifact.bin');
    const storedPath = join(this.storageRootRelative, args.artifactId, fileName);
    const absolutePath = this.absolutePath(storedPath);
    const buffer = Buffer.from(args.contentBase64, 'base64');
    await mkdir(dirname(absolutePath), { recursive: true });
    await writeFile(absolutePath, buffer);
    return { storedPath, sha256: createHash('sha256').update(buffer).digest('hex'), sizeBytes: buffer.byteLength };
  }

  async loadBase64(storedPath: string): Promise<string> {
    try {
      return (await readFile(this.absolutePath(storedPath))).toString('base64');
    } catch (err) {
      // Pre-migration records may carry a records-root-relative path
      // ('.ingestion-artifacts/<id>/<file>') while the bytes live under
      // <recordsDir>/.ingestion-artifacts. Try that shape once, then rethrow.
      const marker = '.ingestion-artifacts/';
      const idx = storedPath.indexOf(marker);
      if (idx < 0) throw err;
      const rooted = join(this.workspaceRoot, this.storageRootRelative, storedPath.slice(idx + marker.length));
      return (await readFile(rooted)).toString('base64');
    }
  }
}

/**
 * Factory: creates an ArtifactBlobStoreRecorder backed by a RecordStore.
 * Picks the recorder approach over ctx.store because it keeps ArtifactBlobStore
 * decoupled from the store implementation, enables clean testing, and follows
 * the existing pattern in artifactPromotion.ts.
 */
export function createArtifactBlobStoreRecorder(store: RecordStore): ArtifactBlobStoreRecorder {
  return async (input) => {
    // Generate next DREF-##### ID by scanning existing data-references
    const existing = await store.list({ kind: 'data-reference', limit: 5000 });
    let max = 0;
    for (const env of existing) {
      const m = /^DREF-(\d+)$/.exec(env.recordId);
      if (m) {
        const n = Number.parseInt(m[1] ?? '0', 10);
        if (n > max) max = n;
      }
    }
    const drefId = `DREF-${String(max + 1).padStart(6, '0')}`;

    // format is always a non-empty string ('bin' when the name has no extension),
    // so it is emitted unconditionally — there is no exactOptionalPropertyTypes
    // absent/undefined case to guard here.
    const format = formatForPath(input.fileName);
    const drefPayload: Record<string, unknown> = {
      kind: 'data-reference',
      id: drefId,
      title: input.fileName || input.artifactId,
      storageDeviceId: input.deviceId,
      path: input.path,
      contentHash: input.contentHash,
      sizeBytes: input.sizeBytes,
      dataKind: 'binary',
      format,
      acquiredAt: new Date().toISOString(),
    };

    const result = await store.create({
      envelope: { recordId: drefId, schemaId: DATA_REF_SCHEMA, payload: drefPayload },
      message: `Store ingestion artifact ${input.artifactId} -> ${drefId}`,
    });
    if (!result.success) {
      throw new Error(`Failed to create data-reference ${drefId}: ${result.error ?? 'unknown'}`);
    }
    return { drefId };
  };
}
