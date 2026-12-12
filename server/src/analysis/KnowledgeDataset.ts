import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { parse } from 'yaml';
import { z } from 'zod';
import type { AppContext } from '../server.js';
import type { SourcePin } from '../provenance/types.js';
import { canonical, contentHash, object } from '../revisions/RecordRevisionService.js';
import { invalid, KnowledgeRecords, recordId } from '../knowledge/KnowledgeRecords.js';
import { pinsIn } from '../security/knowledgeDependencies.js';
import {
  replayShareFold,
  reopenPaperText,
  type PaperPage,
  type PaperSelection,
} from '../knowledge/paper/PaperEvidence.js';
import { SourceUnavailable } from '../retrieval/types.js';

interface Definition {
  title: string;
  version: number;
  rowUnit: 'comparison' | 'biological-unit';
  unit: string;
  requiredAggregationLevel?: 'individual';
  match: string[];
  splitBy: string;
  missing: string;
  qc: string;
  features: string[];
  reference: SourcePin;
}
const profiles = parse(
  readFileSync(new URL('../../../config/analysis/knowledge-datasets.yaml', import.meta.url), 'utf8'),
) as Record<string, Omit<Definition, 'reference'>>;
export const datasetRequest = z
  .object({
    profile: z.enum(['comparison', 'individual']),
    reference: z.string().min(1),
    observations: z.array(z.string().min(1)).min(1).max(200),
  })
  .strict();
const engine = 'native:knowledge-dataset/v1';
const unknown = (v: unknown) =>
  v == null ||
  object(v).unresolvedLabel != null ||
  (typeof v === 'string' &&
    (!v.trim() || /^(unknown|unreported|unspecified|unresolved|not reported)$/i.test(v)));
const fingerprint = (v: unknown) => (object(v).kind === 'record' ? [object(v).id, object(v).contentHash] : v);
const stableSort = (pins: SourcePin[]) =>
  pins.sort((a, b) => a.id.localeCompare(b.id) || a.revisionRef.id.localeCompare(b.revisionRef.id));
// Exported so declaration emit can name it in KnowledgeDataset.load()'s
 // public return type (TS4058 in AnalysisHandlers). Type-only; no runtime change.
export interface Decision {
  observation: SourcePin;
  splitKey?: string;
  status: 'included' | 'excluded' | 'unresolved';
  reasons: string[];
  state: string;
  symbol?: string;
  unit?: string;
  value?: number;
  features?: Record<string, unknown>;
  groups?: unknown;
  biologicalUnitId?: string;
  biologicalGroup?: string;
  comparison?: unknown;
  origin: string;
  experimentalUnit?: unknown;
  aggregation?: unknown;
  qc?: unknown;
  measuredAt?: unknown;
  timepoint?: unknown;
  uncertainty: unknown;
  significance: unknown;
  lineage: SourcePin[];
}

export class KnowledgeDataset {
  private r: KnowledgeRecords;
  constructor(
    ctx: AppContext,
    private actor: string,
  ) {
    this.r = new KnowledgeRecords(ctx, actor);
  }
  private async describe(pin: SourcePin) {
    const r = this.r,
      obs = await r.resolve(pin, 'paper-observation'),
      m = obs.measurement ? await r.resolve(obs.measurement as SourcePin, 'measurement-definition') : {},
      exp = obs.experiment ? await r.resolve(obs.experiment as SourcePin, 'source-experiment') : {};
    const details = object(object(obs.runResult).details);
    const group = object(exp.groups),
      comp = object(obs.comparison);
    const specimen = details.specimen ?? exp.specimen;
    return {
      obs,
      m,
      exp,
      details,
      fields: { ...m, specimen } as Record<string, unknown>,
      features: {
        specimen,
        intervention: object(group[String(comp.interventionGroup)]).description,
        comparator: object(group[String(comp.comparatorGroup)]).description,
      },
    };
  }
  private async table(def: Definition, candidates: SourcePin[]) {
    const expected = await this.describe(def.reference);
    if (!expected.obs.measurement) invalid('Choose a quantitative reference observation.');
    const decisions: Decision[] = [];
    for (const pin of stableSort([...candidates])) {
      const { obs, details, fields, features, exp } = await this.describe(pin);
      const lineage = new Map<string, SourcePin>();
      const visit = async (p: SourcePin) => {
        if (lineage.has(p.revisionRef.id)) return;
        if (lineage.size >= 256) invalid('The observation lineage exceeds the bounded dataset size.');
        lineage.set(p.revisionRef.id, p);
        const payload = await this.r.resolve(p);
        for (const child of pinsIn(payload)) await visit(child);
      };
      await visit(pin);
      const reporting = object(obs.reported),
        reasons: string[] = [],
        gaps: string[] = [];
      const rowUnit = details.rowUnit ?? (obs.comparison ? 'comparison' : 'unknown');
      if (rowUnit !== def.rowUnit) reasons.push('rowUnit');
      if (obs.unit !== def.unit) reasons.push('unit');
      for (const key of def.match) {
        const actual = fields[key],
          required = expected.fields[key];
        if (unknown(actual) || unknown(required)) gaps.push(key);
        else if (canonical(fingerprint(actual)) !== canonical(fingerprint(required))) reasons.push(key);
      }
      if (def.requiredAggregationLevel && fields.aggregationLevel !== def.requiredAggregationLevel) {
        (unknown(fields.aggregationLevel) ? gaps : reasons).push('aggregationLevel');
      }
      if (!obs.experiment || !features.intervention || !features.comparator) gaps.push('experimental groups');
      const state = String(reporting.state ?? (typeof obs.value === 'number' ? 'numeric' : 'unreported'));
      if (state !== 'numeric' || typeof obs.value !== 'number') reasons.push(state);
      if (
        state === 'numeric' &&
        typeof obs.value === 'number' &&
        (obs.value < 0 || (obs.unit === 'fraction' && obs.value > 1))
      )
        reasons.push('value outside measurement range');
      if (obs.origin === 'measured' && details.qc !== 'passed') reasons.push('qc:' + details.qc);
      if (def.rowUnit === 'biological-unit' && !details.biologicalUnitId) reasons.push('biologicalUnitId');
      let value = obs.value;
      if (obs.origin === 'derived')
        value = await replayShareFold(
          pin,
          async <T>(p: SourcePin, kind: string) => (await this.r.resolve(p, kind)) as T,
        );
      if (obs.origin === 'reported' && obs.reported) {
        const paper = await this.r.resolve(reporting.source as SourcePin, 'paper-source');
        if (
          reopenPaperText(paper.extractedText as PaperPage[], reporting.cell as PaperSelection) !==
          reporting.symbol
        )
          invalid('A reported cell no longer matches its pinned excerpt.');
        if (
          state === 'numeric' &&
          (!/^\+?(?:\d+(?:\.\d*)?|\.\d+)(?:[Ee][+-]?\d+)?$/.test(String(reporting.symbol)) ||
            Number(reporting.symbol) !== obs.value)
        )
          gaps.push('numeric interpretation');
      }
      if (obs.origin === 'measured') {
        const raw = await this.r.resolve(object(obs.runResult).source as SourcePin, 'measurement');
        const row = object((raw.data as unknown[])[Number(details.row)]);
        if (row.value !== value || row.unit !== obs.unit)
          invalid('A measured observation differs from its pinned data row.');
      }
      const status = reasons.length ? 'excluded' : gaps.length ? 'unresolved' : 'included';
      decisions.push({
        observation: pin,
        origin: String(obs.origin),
        ...(exp.experimentalUnit ? { experimentalUnit: exp.experimentalUnit } : {}),
        ...(fields.aggregation ? { aggregation: fields.aggregation } : {}),
        ...(obs.origin === 'measured'
          ? { qc: details.qc, measuredAt: details.measuredAt, timepoint: details.timepoint }
          : {}),
        status,
        reasons: [...reasons, ...gaps.map((k) => 'unknown:' + k)],
        state,
        ...(reporting.symbol ? { symbol: String(reporting.symbol) } : {}),
        ...(obs.unit ? { unit: String(obs.unit) } : {}),
        ...(obs.experiment ? { splitKey: String(object(obs.experiment).id) } : {}),
        ...(obs.comparison ? { comparison: obs.comparison } : {}),
        ...(details.biologicalUnitId
          ? {
              biologicalUnitId: String(details.biologicalUnitId),
              biologicalGroup: String(details.biologicalGroup),
            }
          : {}),
        ...(exp.groups ? { groups: exp.groups } : {}),
        features: Object.fromEntries(
          def.features.filter((k) => object(features)[k] != null).map((k) => [k, object(features)[k]]),
        ),
        uncertainty: obs.uncertainty,
        significance: obs.significance,
        lineage: stableSort([...lineage.values()]),
        ...(status === 'included' ? { value: value as number } : {}),
      });
    }
    // Two reports of one experimental unit cannot become independent training examples.
    const units = new Map<string, Decision[]>();
    for (const row of decisions.filter((d) => d.status === 'included')) {
      const key = canonical([row.splitKey, row.comparison, row.biologicalUnitId]);
      units.set(key, [...(units.get(key) ?? []), row]);
    }
    for (const group of units.values())
      if (group.length > 1) {
        const conflicting = group.some((d) => d.value !== group[0]!.value);
        for (const d of conflicting ? group : group.slice(1)) {
          d.status = conflicting ? 'unresolved' : 'excluded';
          d.reasons.push(
            conflicting ? 'conflicting reports of the same experimental unit' : 'duplicate experimental unit',
          );
          delete d.value;
        }
      }
    return {
      rows: decisions.filter((d) => d.status === 'included'),
      exclusions: decisions.filter((d) => d.status !== 'included'),
    };
  }
  async build(input: z.infer<typeof datasetRequest>) {
    const r = this.r,
      ids = [...new Set(input.observations)].sort(),
      heads: Record<string, string> = {};
    for (const id of new Set([input.reference, ...ids]))
      heads[id] = contentHash((await r.current('paper-observation', id)).payload);
    const profile = profiles[input.profile]!;
    const result = await r.decision(
      'freeze-knowledge-dataset',
      { engine, profile, reference: input.reference, ids, heads },
      async () => {
        const pin = async (id: string) => {
          const p = await r.head('paper-observation', id);
          if (p.contentHash !== heads[id]) invalid('An input changed. Review the dataset again.');
          return p;
        };
        const reference = await pin(input.reference),
          candidates: SourcePin[] = [];
        for (const id of ids) candidates.push(await pin(id));
        const def = { ...profile, reference };
        const definition = await r.save('dataset-definition', recordId('DSET', this.actor, def), def);
        const table = await this.table(def, candidates);
        const revision = await r.save('analysis-revision', recordId('ANREV', this.actor, engine), {
          title: 'Knowledge dataset eligibility',
          entryScript: engine,
          sdkVersion: '1',
        });
        const inputs = stableSort([...r.inputs.values()]);
        const id = recordId('ANR', this.actor, revision, definition, candidates, table),
          artifactId = recordId('AOUT', id, 'observations');
        const run = await r.save('analysis-run', id, {
          title: profile.title,
          revisionRef: revision,
          frozenRevisionRef: revision.revisionRef,
          datasetDefinition: definition,
          status: 'succeeded',
          parameters: { engine, candidates },
          frozenInputRefs: Object.fromEntries(inputs.map((p, i) => ['source' + i, p])),
          outputArtifactRefs: [{ kind: 'record', type: 'analysis-output-artifact', id: artifactId }],
          outputManifest: { artifactRefs: { observations: { artifactRecordId: artifactId } } },
        });
        const artifact = await r.save('analysis-output-artifact', artifactId, {
          title: profile.title,
          runRef: run,
          name: 'observations',
          dataKind: 'table',
          format: 'json',
          datasetDefinition: definition,
          sourceRelations: inputs,
          inlineValue: table,
        });
        return { run, artifact };
      },
    );
    await r.resolve(result.run);
    await r.resolve(result.artifact);
    return result;
  }
  async load(id: string) {
    const r = this.r,
      head = await r.current('analysis-output-artifact', id),
      a = object(head.payload);
    if (!a.datasetDefinition) throw new SourceUnavailable();
    const run = await r.resolve(a.runRef as SourcePin, 'analysis-run');
    const def = (await r.resolve(
      a.datasetDefinition as SourcePin,
      'dataset-definition',
    )) as unknown as Definition;
    if (
      object(run.parameters).engine !== engine ||
      canonical(run.datasetDefinition) !== canonical(a.datasetDefinition)
    )
      invalid('Unknown dataset revision.');
    for (const p of Object.values(object(run.frozenInputRefs))) await r.resolve(p as SourcePin);
    const table = await this.table(def, object(run.parameters).candidates as SourcePin[]);
    if (contentHash(table) !== contentHash(a.inlineValue)) invalid('Replay differs from the frozen table.');
    await r.current('analysis-output-artifact', id);
    return { definition: a.datasetDefinition, run: a.runRef, ...table };
  }
  async export(id: string, requestId: string) {
    const r = this.r,
      table = await this.load(id),
      bytes = JSON.stringify(table, null, 2) + '\n';
    const digest = createHash('sha256').update(bytes).digest('hex');
    const receipt = await r.decision('export-knowledge-dataset', { id, requestId, digest }, async () => {
      const artifact = await r.head('analysis-output-artifact', id);
      return r.save('dataset-export', recordId('EXPORT', this.actor, id, requestId), {
        artifact,
        recipient: this.actor,
        exportedAt: new Date().toISOString(),
        digest,
      });
    });
    await r.resolve(receipt);
    return { bytes, receipt };
  }
}
