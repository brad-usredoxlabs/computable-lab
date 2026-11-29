import { prepareRecordDecision } from '../transactions/recordOperation.js';
import type { AppContext } from '../server.js';
import { ParserRegistry } from './parsers/ParserRegistry.js';
import { evaluateDeclaredCapabilityGate } from '../capabilities/DeclaredCapabilityGate.js';
import { basename } from 'node:path';
import { resolveRawFile } from './rawFileResolver.js';
import { deriveReadEventRef } from './deriveReadEventRef.js';

const MEASUREMENT_SCHEMA_ID = 'https://computable-lab.com/schema/computable-lab/measurement.schema.yaml';

type Ref = {
  kind: 'record' | 'ontology';
  id: string;
  type?: string;
};

import type { MeasurementRow } from './parsers/types.js';

type MeasurementPayload = {
  kind: 'measurement';
  recordId: string;
  title: string;
  assayType: 'qpcr' | 'plate_reader' | 'microscopy' | 'gc_fid' | 'gc_ms' | 'flow' | 'other';
  eventGraphRef?: Ref;
  readEventRef?: string;
  equipmentRef?: Ref;
  labwareInstanceRef?: Ref;
  measurementContextRef?: Ref;
  timepoint?: string;
  seriesId?: string;
  channels?: Array<{ channelId: string }>;
  shape?: { wells?: number; channels?: number };
  data: MeasurementRow[];
  artifacts?: Array<{
    role: string;
    fileRef: {
      file_name: string;
      media_type: string;
      stored_path?: string;
    };
  }>;
  parserInfo: {
    parserId: string;
    parserVersion: string;
    parsedAt: string;
    units?: { time: string; intensity: string };
    metadata?: Record<string, string>;
    // D3 (L2-GC-TRACE-PERSIST-1): the parser-declared ordinate series — the
    // single persisted trace truth. Omitted when the parser declares none.
    trace?: {
      values: number[];
      samplingIntervalSeconds: number;
    };
  };
};

export class MeasurementServiceError extends Error {
  readonly code: string;
  readonly statusCode: number;

  constructor(code: string, message: string, statusCode: number) {
    super(message);
    this.code = code;
    this.statusCode = statusCode;
  }
}

function parseSuffixNumber(id: string, prefix: string): number | null {
  if (!id.startsWith(`${prefix}-`)) return null;
  const suffix = id.slice(prefix.length + 1);
  if (!/^\d+$/.test(suffix)) return null;
  return Number.parseInt(suffix, 10);
}

function parseRef(value: unknown): Ref | undefined {
  if (value === undefined) return undefined;
  if (value === null || typeof value !== 'object') {
    throw new MeasurementServiceError('BAD_REQUEST', 'reference must be an object', 400);
  }
  const ref = value as Record<string, unknown>;
  if (ref.kind !== 'record' && ref.kind !== 'ontology') {
    throw new MeasurementServiceError('BAD_REQUEST', 'reference.kind must be record or ontology', 400);
  }
  if (typeof ref.id !== 'string' || ref.id.length === 0) {
    throw new MeasurementServiceError('BAD_REQUEST', 'reference.id is required', 400);
  }
  return {
    kind: ref.kind,
    id: ref.id,
    ...(typeof ref.type === 'string' && ref.type.length > 0 ? { type: ref.type } : {}),
  };
}

export class MeasurementService {
  private readonly ctx: AppContext;
  private readonly parsers: ParserRegistry;

  constructor(ctx: AppContext) {
    this.ctx = ctx;
    this.parsers = new ParserRegistry();
  }

  private async nextRecordId(): Promise<string> {
    const records = await this.ctx.store.list({ kind: 'measurement' });
    let max = 0;
    for (const envelope of records) {
      const n = parseSuffixNumber(envelope.recordId, 'MSR');
      if (n !== null && n > max) max = n;
    }
    return `MSR-${String(max + 1).padStart(6, '0')}`;
  }

  async ingest(input: {
    equipmentRef?: unknown;
    labwareInstanceRef?: unknown;
    eventGraphRef?: unknown;
    measurementContextRef?: unknown;
    readEventRef?: string;
    timepoint?: string;
    seriesId?: string;
    parserId?: string;
    rawData?: unknown;
  }): Promise<{ recordId: string }> {
    if(this.ctx.store.transactionRequest&&!this.ctx.store.activeTransaction?.()&&!this.ctx.store.preparingRecords?.())return prepareRecordDecision(this.ctx.store,{input:{input},message:'MeasurementService.ingest'},()=>this.ingest(input));

    const parserId = input.parserId ?? 'generic_csv';
    const rawData = input.rawData;
    if (rawData === undefined || rawData === null || typeof rawData !== 'object') {
      throw new MeasurementServiceError('BAD_REQUEST', 'rawData is required and must be an object', 400);
    }
    const raw = rawData as Record<string, unknown>;
    const rawPath = typeof raw['path'] === 'string' ? raw['path'] : undefined;
    if (!rawPath) {
      throw new MeasurementServiceError('BAD_REQUEST', 'rawData.path is required', 400);
    }

    // Same seam as validate-parser: git worktree first, then the device blob store.
    const file = await resolveRawFile(this.ctx, rawPath);
    if (!file) {
      throw new MeasurementServiceError('NOT_FOUND', `raw data file not found: ${rawPath}`, 404);
    }
    const parser = this.parsers.resolve(parserId);
    const parsed = parser.parse(file.content);
    const data = parsed.data;
    const wells = new Set(data.map((d) => d.well));
    const channels = new Set(parsed.channels);
    const eventGraphRef = parseRef(input.eventGraphRef);
    const equipmentRef = parseRef(input.equipmentRef);
    const labwareInstanceRef = parseRef(input.labwareInstanceRef);
    const measurementContextRef = parseRef(input.measurementContextRef);

    const recordId = await this.nextRecordId();
    const parsedAt = new Date().toISOString();
    // u2pubgate: the read-event provenance pointer comes from the stored
    // event-graph's data when the request names none (ONE helper, reused by
    // the RunSheetHandlers mint; events by event_type only). Purely
    // additive: no read event in the graph -> absent, exactly as today.
    const derivedReadEventRef =
      typeof input.readEventRef === 'string' && input.readEventRef.length > 0
        ? undefined
        : eventGraphRef
          ? await deriveReadEventRef(this.ctx.store, eventGraphRef)
          : undefined;
    const readEventRef =
      typeof input.readEventRef === 'string' && input.readEventRef.length > 0 ? input.readEventRef : derivedReadEventRef;
    const payload: MeasurementPayload = {
      kind: 'measurement',
      recordId,
      title: `Measurement ${recordId}`,
      assayType: parsed.assayType,
      ...(eventGraphRef ? { eventGraphRef } : {}),
      ...(readEventRef ? { readEventRef } : {}),
      ...(equipmentRef ? { equipmentRef } : {}),
      ...(labwareInstanceRef ? { labwareInstanceRef } : {}),
      ...(measurementContextRef ? { measurementContextRef } : {}),
      ...(typeof input.timepoint === 'string' && input.timepoint.length > 0 ? { timepoint: input.timepoint } : {}),
      ...(typeof input.seriesId === 'string' && input.seriesId.length > 0 ? { seriesId: input.seriesId } : {}),
      ...(channels.size > 0 ? { channels: [...channels].map((channelId) => ({ channelId })) } : {}),
      shape: {
        wells: wells.size,
        ...(channels.size > 0 ? { channels: channels.size } : {}),
      },
      data,
      artifacts: [
        {
          role: 'raw_data',
          fileRef: {
            file_name: basename(rawPath),
            media_type: parsed.mimeType,
            stored_path: rawPath,
          },
        },
      ],
      parserInfo: {
        parserId: parsed.parserId,
        parserVersion: parsed.parserVersion,
        parsedAt,
        // u0parserinfo: persist the parser's OWN declared units and preamble
        // metadata (MeasurementParseResult) — what the file said, verbatim.
        // Omitted entirely when the parser declares none: never a bare
        // undefined, never a friendly default for a missing/sentinel unit.
        ...(parsed.units !== undefined ? { units: parsed.units } : {}),
        ...(parsed.metadata !== undefined && Object.keys(parsed.metadata).length > 0
          ? { metadata: parsed.metadata }
          : {}),
        // D3: the parser's OWN ordinate series rides the same way — the
        // single persisted trace truth for the render path (the app maps it
        // in traceModel; no re-parse at render, no second copy of the
        // sampling interval). Omitted entirely when the parser declares none.
        ...(parsed.trace !== undefined
          ? {
              trace: {
                values: parsed.trace.values,
                samplingIntervalSeconds: parsed.trace.samplingIntervalSeconds,
              },
            }
          : {}),
      },
    };

    // INSTR-COLLAPSE-1 C2 (OQ-1): the declared capability gate. The measurement
    // schema's equipmentRef slot declares x-capability-gate; this call site is
    // the policy-free interpreter — it rejects the write when the equipment
    // does not declare the verb the producing read event names. With an
    // unannotated schema (e.g. a test fixture) the gate is inert by design.
    const gateViolation = await evaluateDeclaredCapabilityGate({
      payload: payload as unknown as Record<string, unknown>,
      schemaId: MEASUREMENT_SCHEMA_ID,
      validator: this.ctx.validator,
      store: this.ctx.store,
    });
    if (gateViolation) {
      throw new MeasurementServiceError(gateViolation.code, gateViolation.message, 400);
    }

    const result = await this.ctx.store.create({
      envelope: {
        recordId,
        schemaId: MEASUREMENT_SCHEMA_ID,
        payload,
      },
      message: `Ingest measurement ${recordId}`,
    });
    if (!result.success) {
      throw new MeasurementServiceError('CREATE_FAILED', result.error ?? 'failed to persist measurement', 400);
    }
    return { recordId };
  }
}
