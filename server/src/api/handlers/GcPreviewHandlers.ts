/**
 * GcPreviewHandlers — fast, read-only GC-FID trace decoding and ephemeral
 * peak-integration preview (zero canonical writes, zero draft ceremony).
 *
 * Uses the configured StorageService provider (local-mount / NAS / S3) to
 * read FID1A.CH (and optional SAMPLE.XML) from a .D directory, then delegates
 * decoding and in-memory integration to `computable_lab_analysis.gc_preview`.
 */
import { spawn } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parse } from 'yaml';
import type { FastifyRequest, FastifyReply } from 'fastify';
import type { AppContext } from '../../server.js';
import type {ReadContext} from '../../readContext.js';
import { StorageError, assertSafeRelativePath } from '../../storage/types.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const PYTHON_SRC_DIR = resolve(__dirname, '../../../python-executor-service/src');
const BASELINE_REGISTRY_PATH = resolve(__dirname, '../../../../config/analysis/gc-baseline-methods.yaml');

/**
 * The baseline method registry is DATA (config/analysis/gc-baseline-methods.yaml):
 * method names, parameters, defaults, bounds, units and the library pin.
 * This loader reads and structurally checks it; it adds no policy.
 */
export function gcBaselineMethodRegistry(): Record<string, unknown> {
  const registry = parse(readFileSync(BASELINE_REGISTRY_PATH, 'utf8'));
  if (
    !registry ||
    typeof registry !== 'object' ||
    typeof (registry as { methods?: unknown }).methods !== 'object' ||
    !(registry as { methods?: unknown }).methods
  )
    throw new Error('The baseline method registry is invalid.');
  return registry as Record<string, unknown>;
}

export interface GcTraceQuery {
  deviceId?: string;
  directoryKey?: string;
  maxPoints?: string;
}

export interface GcPreviewIntegrationBody {
  deviceId: string;
  directoryKey: string;
  areaRejectPaS?: number;
  areaRejectPaMin?: number;
  heightRejectPa?: number;
  baselineCorrection?: string;
  baselineWindowS?: number;
  peakWidthS?: number;
  slopeSensitivity?: number;
  minWidthFactor?: number;
  maxWidthFactor?: number;
  solventExclusions?: Array<{ startMin: number; endMin: number }>;
  /** Pre-flight for a declared peak split (conjoined peak). */
  manualSplits?: Array<{ atMin: number }>;
  /** Fully declared timed events, including per-region settings. */
  timedEvents?: Array<{
    atMin: number;
    integration: 'on' | 'off';
    slopeSensitivity?: number;
    peakWidthS?: number;
    areaRejectPaMin?: number;
    heightRejectPa?: number;
  }>;
}

async function readStreamToBuffer(stream: NodeJS.ReadableStream): Promise<Buffer> {
  const chunks: Buffer[] = [];
  for await (const chunk of stream) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  }
  return Buffer.concat(chunks);
}

/** Spawn the executor's one-shot preview driver. Exported so the working
 * analysis apply path uses the SAME production driver (no second, divergent
 * Python entry point). */
export async function runGcPreviewPython(payload: Record<string, unknown>): Promise<Record<string, unknown>> {
  return new Promise((resolvePromise, rejectPromise) => {
    const child = spawn('python3', ['-m', 'computable_lab_analysis.gc_preview'], {
      env: {
        ...process.env,
        PYTHONPATH: process.env.PYTHONPATH
          ? `${PYTHON_SRC_DIR}:${process.env.PYTHONPATH}`
          : PYTHON_SRC_DIR,
      },
      stdio: ['pipe', 'pipe', 'pipe'],
    });

    const stdoutChunks: Buffer[] = [];
    const stderrChunks: Buffer[] = [];
    child.stdout.on('data', (chunk: Buffer) => stdoutChunks.push(chunk));
    child.stderr.on('data', (chunk: Buffer) => stderrChunks.push(chunk));
    child.on('error', (err) => rejectPromise(err));
    child.on('close', (code) => {
      const stdout = Buffer.concat(stdoutChunks).toString('utf8').trim();
      const stderr = Buffer.concat(stderrChunks).toString('utf8').trim();
      if (!stdout) {
        rejectPromise(new Error(stderr || `gc_preview exited with code ${code}`));
        return;
      }
      try {
        resolvePromise(JSON.parse(stdout) as Record<string, unknown>);
      } catch {
        rejectPromise(new Error(`Invalid JSON from gc_preview: ${stdout.slice(0, 200)}`));
      }
    });

    child.stdin.write(JSON.stringify(payload));
    child.stdin.end();
  });
}

async function readAcquisitionFiles(
  ctx: ReadContext,
  deviceId: string,
  directoryKey: string,
  includeSampleXml: boolean,
): Promise<{ fid1aChBase64: string; sampleXmlBase64?: string }> {
  assertSafeRelativePath(directoryKey);
  const provider = ctx.storageService.getProvider(deviceId);
  const cleanDir = directoryKey.replace(/\/+$/, '');
  const chPath = cleanDir ? `${cleanDir}/FID1A.CH` : 'FID1A.CH';
  const chStream = await provider.read(chPath);
  const chBuf = await readStreamToBuffer(chStream);

  let sampleXmlBase64: string | undefined;
  if (includeSampleXml) {
    try {
      const xmlPath = cleanDir ? `${cleanDir}/SAMPLE.XML` : 'SAMPLE.XML';
      const xmlStream = await provider.read(xmlPath);
      const xmlBuf = await readStreamToBuffer(xmlStream);
      sampleXmlBase64 = xmlBuf.toString('base64');
    } catch {
      // SAMPLE.XML is optional for trace preview
    }
  }

  return {
    fid1aChBase64: chBuf.toString('base64'),
    ...(sampleXmlBase64 ? { sampleXmlBase64 } : {}),
  };
}

/** Read/decode only: no intake, integration, drafts or record writes. */
export async function readGcAcquisitionTrace(ctx:ReadContext,deviceId:string,directoryKey:string,maxPoints=4000){
 const files=await readAcquisitionFiles(ctx,deviceId,directoryKey,true);
 const result=await runGcPreviewPython({mode:'trace',source:`${deviceId}:${directoryKey}/FID1A.CH`,maxPoints,...files});
 if(!result.success)throw new Error(String(result.error??'The acquisition trace could not be decoded.'));
 return result;
}

export function createGcPreviewHandlers(ctx: AppContext) {
  async function getTrace(
    request: FastifyRequest<{ Querystring: GcTraceQuery }>,
    reply: FastifyReply,
  ) {
    const deviceId = request.query?.deviceId?.trim() ?? '';
    const directoryKey = request.query?.directoryKey?.trim() ?? '';
    const maxPoints = request.query?.maxPoints ? Number(request.query.maxPoints) : 4000;

    if (!deviceId || !directoryKey) {
      return reply.status(400).send({
        success: false,
        error: 'deviceId and directoryKey query parameters are required',
      });
    }
    if (!ctx.storageService.has(deviceId)) {
      return reply.status(404).send({
        success: false,
        error: `storage device not found: ${deviceId}`,
      });
    }

    try {
      const files = await readAcquisitionFiles(ctx, deviceId, directoryKey, true);
      const result = await runGcPreviewPython({
        mode: 'trace',
        source: `${deviceId}:${directoryKey}/FID1A.CH`,
        maxPoints: Number.isFinite(maxPoints) && maxPoints > 0 ? maxPoints : 4000,
        ...files,
      });
      if (!result.success) {
        return reply.status(422).send(result);
      }
      return reply.send(result);
    } catch (err) {
      if (err instanceof StorageError) {
        const status = err.code === 'NOT_FOUND' ? 404 : err.code === 'TRAVERSAL_BLOCKED' ? 400 : 500;
        return reply.status(status).send({ success: false, code: err.code, error: err.message });
      }
      return reply.status(500).send({
        success: false,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }

  async function previewIntegration(
    request: FastifyRequest<{ Body: GcPreviewIntegrationBody }>,
    reply: FastifyReply,
  ) {
    const body = request.body ?? ({} as GcPreviewIntegrationBody);
    const deviceId = typeof body.deviceId === 'string' ? body.deviceId.trim() : '';
    const directoryKey = typeof body.directoryKey === 'string' ? body.directoryKey.trim() : '';

    if (!deviceId || !directoryKey) {
      return reply.status(400).send({
        success: false,
        error: 'deviceId and directoryKey are required',
      });
    }
    if (!ctx.storageService.has(deviceId)) {
      return reply.status(404).send({
        success: false,
        error: `storage device not found: ${deviceId}`,
      });
    }

    try {
      const files = await readAcquisitionFiles(ctx, deviceId, directoryKey, false);
      const result = await runGcPreviewPython({
        mode: 'preview',
        source: `${deviceId}:${directoryKey}/FID1A.CH`,
        ...files,
        ...(body.areaRejectPaS !== undefined ? { areaRejectPaS: body.areaRejectPaS } : {}),
        ...(body.areaRejectPaMin !== undefined ? { areaRejectPaMin: body.areaRejectPaMin } : {}),
        ...(body.heightRejectPa !== undefined ? { heightRejectPa: body.heightRejectPa } : {}),
        ...(body.baselineCorrection !== undefined ? { baselineCorrection: body.baselineCorrection } : {}),
        ...(body.baselineWindowS !== undefined ? { baselineWindowS: body.baselineWindowS } : {}),
        ...(body.peakWidthS !== undefined ? { peakWidthS: body.peakWidthS } : {}),
        ...(body.slopeSensitivity !== undefined ? { slopeSensitivity: body.slopeSensitivity } : {}),
        ...(body.minWidthFactor !== undefined ? { minWidthFactor: body.minWidthFactor } : {}),
        ...(body.maxWidthFactor !== undefined ? { maxWidthFactor: body.maxWidthFactor } : {}),
        ...(body.solventExclusions !== undefined ? { solventExclusions: body.solventExclusions } : {}),
        ...(body.manualSplits !== undefined ? { manualSplits: body.manualSplits } : {}),
        ...(body.timedEvents !== undefined ? { timedEvents: body.timedEvents } : {}),
      });
      if (!result.success) {
        return reply.status(422).send(result);
      }
      return reply.send(result);
    } catch (err) {
      if (err instanceof StorageError) {
        const status = err.code === 'NOT_FOUND' ? 404 : err.code === 'TRAVERSAL_BLOCKED' ? 400 : 500;
        return reply.status(status).send({ success: false, code: err.code, error: err.message });
      }
      return reply.status(500).send({
        success: false,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }

  /** GET /api/gc/baseline-methods — the declared method registry (data). */
  async function baselineMethods(_request: FastifyRequest, reply: FastifyReply) {
    try {
      return reply.send(gcBaselineMethodRegistry());
    } catch (err) {
      return reply.status(503).send({ error: (err as Error).message });
    }
  }

  /**
   * POST /api/gc/baseline-preview — read-only baseline fit preview. Decodes
   * the acquisition trace and runs the registered estimator in the executor
   * environment; zero canonical writes, zero draft ceremony. The result is a
   * preview only: the current integration is untouched until an explicit
   * apply, which this endpoint never performs.
   */
  async function baselinePreview(
    request: FastifyRequest<{ Body: {
      deviceId?: string; directoryKey?: string; method?: string;
      params?: Record<string, unknown>; offRegions?: Array<{ startMin: number; endMin: number | null }>;
    } }>,
    reply: FastifyReply,
  ) {
    const body = request.body ?? {};
    const deviceId = typeof body.deviceId === 'string' ? body.deviceId.trim() : '';
    const directoryKey = typeof body.directoryKey === 'string' ? body.directoryKey.trim() : '';
    const method = typeof body.method === 'string' ? body.method.trim() : '';
    if (!deviceId || !directoryKey || !method)
      return reply.status(400).send({ success: false, code: 'INPUT_INVALID', error: 'deviceId, directoryKey and method are required.' });
    if (!ctx.storageService.has(deviceId))
      return reply.status(404).send({ success: false, code: 'DEVICE_NOT_FOUND', error: `storage device not found: ${deviceId}` });
    try {
      const trace = await readGcAcquisitionTrace(ctx, deviceId, directoryKey, 6000);
      const result = await runGcPreviewPython({
        mode: 'baseline',
        axis: trace.timeMin,
        values: trace.signalPa,
        method,
        params: body.params ?? {},
        offRegions: body.offRegions ?? [],
      });
      if (!result.success) return reply.status(422).send(result);
      return reply.send(result);
    } catch (err) {
      if (err instanceof StorageError) {
        const status = err.code === 'NOT_FOUND' ? 404 : err.code === 'TRAVERSAL_BLOCKED' ? 400 : 500;
        return reply.status(status).send({ success: false, code: err.code, error: err.message });
      }
      return reply.status(500).send({ success: false, error: err instanceof Error ? err.message : String(err) });
    }
  }

  return { getTrace, previewIntegration, baselineMethods, baselinePreview };
}
