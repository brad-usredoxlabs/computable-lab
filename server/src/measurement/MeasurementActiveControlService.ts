import { randomUUID } from 'node:crypto';
import { contentHash } from '../revisions/RecordRevisionService.js';
import { assertDispatchReady, prepareRecordDecision, recordDecision, recoverRecordDecision, recordRepository } from '../transactions/recordOperation.js';
import type { AppContext } from '../server.js';
import { SidecarRunner } from '../execution/sidecar/SidecarRunner.js';
import { MeasurementService, MeasurementServiceError } from './MeasurementService.js';
import { evaluateDeclaredCapabilityGate } from '../capabilities/DeclaredCapabilityGate.js';
import { AdapterParameterError, validateActiveReadParameters } from '../execution/adapters/AdapterRuntimeSchemas.js';
import { generateGeminiMeasurementFixture } from '../execution/sidecar/SimulatorContracts.js';
import { parseGeminiActiveReadResponse } from '../execution/sidecar/BridgeContracts.js';
import { SidecarContractConformanceService } from '../execution/SidecarContractConformanceService.js';

const INSTRUMENT_LOG_SCHEMA_ID = 'https://computable-lab.com/schema/computable-lab/instrument-log.schema.yaml';
const MEASUREMENT_SCHEMA_ID = 'https://computable-lab.com/schema/computable-lab/measurement.schema.yaml';

type ActiveReadAdapterId =
  | 'molecular_devices_gemini'
  | 'abi_7500_qpcr'
  | 'agilent_6890n_gc'
  | 'metrohm_761_ic';

type ActiveReadRequest = {
  adapterId: ActiveReadAdapterId;
  // Sidecar active-read contract field NAME (gemini-active-read-request.schema.yaml);
  // C2 pins its TARGET to equipment. Feeds measurement.equipmentRef on ingest.
  instrumentRef?: unknown;
  labwareInstanceRef?: unknown;
  eventGraphRef?: unknown;
  measurementContextRef?: unknown;
  readEventRef?: string;
  seriesId?: string;
  parserId?: string;
  outputPath?: string;
  parameters?: Record<string, unknown>;
};

type FetchLikeResponse = {
  ok: boolean;
  status: number;
  text: () => Promise<string>;
};

type FetchLike = (input: string, init?: { method?: string; headers?: Record<string, string>; body?: string }) => Promise<FetchLikeResponse>;

function commandForAdapter(adapterId: ActiveReadAdapterId): { command: string; args: string[]; defaultParserId: string } {
  if (adapterId === 'molecular_devices_gemini') {
    return {
      command: process.env['LABOS_SIDECAR_GEMINI_CMD'] ?? 'echo',
      args: (process.env['LABOS_SIDECAR_GEMINI_ARGS'] ?? '{"rawDataPath":"records/inbox/gemini.csv"}').split(' ').filter(Boolean),
      defaultParserId: 'gemini_csv',
    };
  }
  if (adapterId === 'abi_7500_qpcr') {
    return {
      command: process.env['LABOS_SIDECAR_ABI_7500_CMD'] ?? 'echo',
      args: (process.env['LABOS_SIDECAR_ABI_7500_ARGS'] ?? '{"rawDataPath":"records/inbox/abi7500.csv"}').split(' ').filter(Boolean),
      defaultParserId: 'abi7500_csv',
    };
  }
  if (adapterId === 'agilent_6890n_gc') {
    return {
      command: process.env['LABOS_SIDECAR_AGILENT_6890N_CMD'] ?? 'echo',
      args: (process.env['LABOS_SIDECAR_AGILENT_6890N_ARGS'] ?? '{"rawDataPath":"records/inbox/agilent6890.csv"}').split(' ').filter(Boolean),
      defaultParserId: 'agilent_6890_csv_stub',
    };
  }
  return {
    command: process.env['LABOS_SIDECAR_METROHM_761_CMD'] ?? 'echo',
    args: (process.env['LABOS_SIDECAR_METROHM_761_ARGS'] ?? '{"rawDataPath":"records/inbox/metrohm761.csv"}').split(' ').filter(Boolean),
    defaultParserId: 'metrohm_761_csv_stub',
  };
}

function parseSuffixNumber(id: string, prefix: string): number | null {
  if (!id.startsWith(`${prefix}-`)) return null;
  const suffix = id.slice(prefix.length + 1);
  if (!/^\d+$/.test(suffix)) return null;
  return Number.parseInt(suffix, 10);
}

export class MeasurementActiveControlError extends Error {
  readonly code: string;
  readonly statusCode: number;

  constructor(code: string, message: string, statusCode: number) {
    super(message);
    this.code = code;
    this.statusCode = statusCode;
  }
}

export class MeasurementActiveControlService {
  private readonly ctx: AppContext;
  private readonly sidecarRunner: SidecarRunner;
  private readonly measurements: MeasurementService;
  private readonly fetchFn: FetchLike;
  private readonly sidecarContracts: SidecarContractConformanceService;

  constructor(
    ctx: AppContext,
    sidecarRunner: SidecarRunner = new SidecarRunner(),
    measurements?: MeasurementService,
    fetchFn?: FetchLike
  ) {
    this.ctx = ctx;
    this.sidecarRunner = sidecarRunner;
    this.measurements = measurements ?? new MeasurementService(ctx);
    this.fetchFn = fetchFn ?? (globalThis.fetch as unknown as FetchLike);
    this.sidecarContracts = new SidecarContractConformanceService(ctx);
  }

  private async nextLogId(): Promise<string> {
    const records = await this.ctx.store.list({ kind: 'instrument-log' });
    let max = 0;
    for (const envelope of records) {
      const n = parseSuffixNumber(envelope.recordId, 'ILOG');
      if (n !== null && n > max) max = n;
    }
    return `ILOG-${String(max + 1).padStart(6, '0')}`;
  }

  async performActiveRead(input: ActiveReadRequest, operationId:string = randomUUID()): Promise<{
    adapterId: ActiveReadAdapterId;
    measurementId: string;
    logId: string;
    rawDataPath: string;
  }> {
    assertDispatchReady(this.ctx.store,'Instrument active read');
    const operation={operationId:'measurement/active-read/'+operationId+'/completed',input,message:'Publish active measurement and instrument log'};
    const recovered=await recoverRecordDecision<{adapterId:ActiveReadAdapterId;measurementId:string;logId:string;rawDataPath:string}>(this.ctx.store,operation);
    if(recovered.found)return recovered.value;
    const command = commandForAdapter(input.adapterId);
    let parameters: Record<string, unknown>;
    try {
      parameters = validateActiveReadParameters(input.adapterId, input.parameters);
    } catch (err) {
      if (err instanceof AdapterParameterError) {
        throw new MeasurementActiveControlError(err.code, err.message, err.statusCode);
      }
      throw err;
    }

    // INSTR-READCHAIN-1 (d) / ruling §2D: fail-fast pre-flight BEFORE the
    // dispatch expression below. The declared capability gate (the REAL
    // measurement.schema.yaml x-capability-gate on equipmentRef, interpreted
    // by the SAME DeclaredCapabilityGate interpreter against the SAME schema
    // annotation — zero new policy) is evaluated before any sidecar/hardware
    // dispatch, so a request whose verb chain is unresolvable never writes an
    // orphan simulator fixture, never POSTs to the live read URL, and never
    // spawns an adapter process. The error class is deliberately
    // MeasurementServiceError — identical to the ingest-side gate throw
    // (MeasurementService.ts), so MeasurementHandlers' existing catch
    // produces the byte-identical structured 400; only the TIMING moves.
    // The ingest-side gate call STAYS as defense-in-depth for every other
    // write path (uploads, direct ingest).
    const gateViolation = await evaluateDeclaredCapabilityGate({
      payload: {
        // The active-read contract ref (instrumentRef) IS the measurement's
        // equipmentRef on ingest — the pre-flight checks the same join.
        ...(input.instrumentRef !== undefined ? { equipmentRef: input.instrumentRef } : {}),
        ...(input.eventGraphRef !== undefined ? { eventGraphRef: input.eventGraphRef } : {}),
        ...(input.readEventRef !== undefined ? { readEventRef: input.readEventRef } : {}),
      },
      schemaId: MEASUREMENT_SCHEMA_ID,
      validator: this.ctx.validator,
      store: this.ctx.store,
    });
    if (gateViolation) {
      throw new MeasurementServiceError(gateViolation.code, gateViolation.message, 400);
    }

    // Persist intent before touching hardware. A replay with no completion is ambiguous,
    // so it must be reconciled instead of automatically commanding the instrument again.
    if(this.ctx.store.transactionRequest){
      const path='records/dispatch-intents/measurement-'+contentHash({actor:this.ctx.store.operationActor?.()??this.ctx.store.serviceIdentity?.(),operationId})+'.json';
      const dispatch={operationId:'measurement/active-read/'+operationId+'/dispatch',input,message:'Queue instrument active read'};
      if((await recoverRecordDecision(this.ctx.store,dispatch)).found)throw new MeasurementActiveControlError('DISPATCH_RECONCILIATION_REQUIRED','A previous dispatch attempt needs reconciliation before another read.',409);
      const dispatchToken=randomUUID();
      const queued=await recordDecision(this.ctx.store,dispatch,async()=>{
        const saved=await recordRepository(this.ctx).createFile({path,content:JSON.stringify({operationId,input,status:'dispatch_pending'}),message:'Queue active read'});
        if(!saved.success)throw new MeasurementActiveControlError('DISPATCH_RECONCILIATION_REQUIRED','A previous dispatch attempt needs reconciliation before another read.',409);
        return {path,dispatchToken};
      });
      if(queued.dispatchToken!==dispatchToken)throw new MeasurementActiveControlError('DISPATCH_RECONCILIATION_REQUIRED','A previous dispatch attempt needs reconciliation before another read.',409);
    }
    const startedAt = new Date().toISOString();
    const runResult = (input.adapterId === 'molecular_devices_gemini'
      && (process.env['LABOS_SIMULATE_GEMINI'] === '1' || parameters['simulate'] === true))
      ? await (async () => {
          const simulated = await generateGeminiMeasurementFixture(this.ctx, {
            outputPath: input.outputPath ?? 'records/inbox/gemini_simulated.csv',
            parameters,
          });
          return {
            ok: true,
            exitCode: 0,
            stdout: simulated.stdout,
            stderr: '',
          };
        })()
      : (input.adapterId === 'molecular_devices_gemini' && process.env['LABOS_GEMINI_READ_URL'])
        ? await (async () => {
            const url = process.env['LABOS_GEMINI_READ_URL']!;
            const token = process.env['LABOS_GEMINI_API_TOKEN'];
            const headers: Record<string, string> = {
              'content-type': 'application/json',
              ...(token ? { authorization: `Bearer ${token}` } : {}),
            };
            const requestPayload = {
              adapterId: input.adapterId,
              ...(input.instrumentRef !== undefined ? { instrumentRef: input.instrumentRef } : {}),
              ...(input.outputPath !== undefined ? { outputPath: input.outputPath } : {}),
              parameters,
            };
            const contractCheck = this.sidecarContracts.validatePayloadIfSchemaAvailable(
              'molecular_devices_gemini.active_read.request',
              requestPayload,
            );
            if (contractCheck.checked && !contractCheck.valid) {
              throw new MeasurementActiveControlError(
                'BAD_REQUEST',
                'Gemini active-read payload failed sidecar contract validation',
                400,
              );
            }
            const response = await this.fetchFn(url, {
              method: 'POST',
              headers,
              body: JSON.stringify(requestPayload),
            });
            const text = await response.text();
            return {
              ok: response.ok,
              exitCode: response.ok ? 0 : response.status,
              stdout: response.ok ? text : '',
              stderr: response.ok ? '' : text,
            };
          })()
      : await this.sidecarRunner.run({
          target: input.adapterId,
          command: command.command,
          args: [
            ...command.args,
            ...(Object.keys(parameters).length > 0 ? [JSON.stringify(parameters)] : []),
          ],
          timeoutMs: 120_000,
        });
    const completedAt = new Date().toISOString();
    if (!runResult.ok) {
      throw new MeasurementActiveControlError(
        'ACTIVE_CONTROL_FAILED',
        `Active read failed for ${input.adapterId}: ${runResult.stderr || runResult.stdout}`,
        502
      );
    }

    let rawDataPath = input.outputPath;
    let contractVersion: string | undefined;
    let legacyContract: boolean | undefined;
    if (!rawDataPath) {
      try {
        if (input.adapterId === 'molecular_devices_gemini') {
          const parsed = parseGeminiActiveReadResponse(runResult.stdout);
          rawDataPath = parsed.rawDataPath;
          contractVersion = parsed.contractVersion;
          legacyContract = parsed.legacy;
        } else {
          const trimmed = runResult.stdout.trim();
          if (trimmed) {
            const parsed = JSON.parse(trimmed) as Record<string, unknown>;
            if (typeof parsed['rawDataPath'] === 'string') {
              rawDataPath = parsed['rawDataPath'];
            }
          }
        }
      } catch (err) {
        throw new MeasurementActiveControlError(
          'BAD_SIDECAR_RESPONSE',
          err instanceof Error ? err.message : String(err),
          400
        );
      }
    }
    if (!rawDataPath) {
      throw new MeasurementActiveControlError(
        'BAD_SIDECAR_RESPONSE',
        `Active read sidecar did not provide rawDataPath for ${input.adapterId}`,
        400
      );
    }

    return prepareRecordDecision(this.ctx.store,operation,async()=>{
    const measurement = await this.measurements.ingest({
      // The active-read contract ref (name retained) becomes the measurement's equipmentRef.
      ...(input.instrumentRef !== undefined ? { equipmentRef: input.instrumentRef } : {}),
      ...(input.labwareInstanceRef !== undefined ? { labwareInstanceRef: input.labwareInstanceRef } : {}),
      ...(input.eventGraphRef !== undefined ? { eventGraphRef: input.eventGraphRef } : {}),
      ...(input.measurementContextRef !== undefined ? { measurementContextRef: input.measurementContextRef } : {}),
      ...(input.readEventRef !== undefined ? { readEventRef: input.readEventRef } : {}),
      ...(input.seriesId !== undefined ? { seriesId: input.seriesId } : {}),
      parserId: input.parserId ?? command.defaultParserId,
      rawData: { path: rawDataPath },
    });

    const logId = await this.nextLogId();
    const savedLog=await this.ctx.store.create({
      envelope: {
        recordId: logId,
        schemaId: INSTRUMENT_LOG_SCHEMA_ID,
        payload: {
          kind: 'instrument-log',
          id: logId,
          logType: 'instrument_readout',
          status: 'completed',
          // instrument-log keeps its audit-retained property NAME; the ref TARGET is equipment.
          ...(input.instrumentRef ? { instrumentRef: input.instrumentRef } : {}),
          ...(input.eventGraphRef ? { eventGraphRef: input.eventGraphRef } : {}),
          startedAt,
          completedAt,
          entries: [
            {
              timestamp: startedAt,
              entryType: 'info',
              message: `Active read started for ${input.adapterId}`,
              data: {
                adapterId: input.adapterId,
                command: command.command,
                args: command.args,
                parameters,
              },
            },
            {
              timestamp: completedAt,
              entryType: 'telemetry',
              message: `Active read completed (${measurement.recordId})`,
              data: {
                measurementId: measurement.recordId,
                rawDataPath,
                ...(contractVersion ? { contractVersion } : {}),
                ...(legacyContract !== undefined ? { legacyContract } : {}),
              },
            },
          ],
          artifacts: [
            {
              role: 'raw_data',
              fileRef: {
                uri: rawDataPath,
                mimeType: 'text/csv',
                label: `Active read raw output for ${input.adapterId}`,
              },
            },
          ],
        },
      },
      message: `Create active read log ${logId}`,
      skipValidation: true,
      skipLint: true,
    });

    if(!savedLog.success)throw new Error(savedLog.error??'Could not save instrument log.');
    return {
      adapterId: input.adapterId,
      measurementId: measurement.recordId,
      logId,
      rawDataPath,
    };
    });
  }
}
