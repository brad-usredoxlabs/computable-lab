import { DerivationEngine, type DerivationModel } from '../../compiler/derive/DerivationEngine.js';
import { loadSeedModel } from '../../compiler/derive/seedModels.js';
import { StandardOperatorRegistry } from '../../compiler/derive/operators.js';
import type { SourcePin } from '../../provenance/types.js';
import { textHash } from '../../retrieval/PassageAdapters.js';
import type { SourceVersions } from '../../retrieval/SourceVersions.js';
import { SourceUnavailable } from '../../retrieval/types.js';
import { canonical } from '../../revisions/RecordRevisionService.js';
import type { ReadView, SourceReadService } from '../../security/SourceReadService.js';

export interface PaperPage { pageNumber: number; text: string }
export interface PaperRange {
  label: string;
  page: number;
  firstLine: number;
  startColumn: number;
  lastLine: number;
  endColumn: number;
}
export interface PaperSelection extends PaperRange { excerptHash: string }

function excerpt(pages: PaperPage[], range: PaperRange): string {
  const matches = pages.filter(page => page.pageNumber === range.page);
  if (matches.length !== 1) throw new Error('Selected page is missing or ambiguous.');
  const lines = matches[0]!.text.split(/\r\n|\n|\r/);
  const {firstLine, lastLine, startColumn, endColumn} = range;
  if (![firstLine, lastLine, startColumn, endColumn].every(Number.isInteger)
      || firstLine < 1 || lastLine < firstLine || lastLine > lines.length
      || startColumn < 0 || endColumn < 0 || startColumn > lines[firstLine - 1]!.length
      || endColumn > lines[lastLine - 1]!.length || (firstLine === lastLine && endColumn <= startColumn)) {
    throw new Error('Selection is outside the extracted text.');
  }
  const selected = lines.slice(firstLine - 1, lastLine);
  selected[selected.length - 1] = selected[selected.length - 1]!.slice(0, endColumn);
  selected[0] = selected[0]!.slice(startColumn);
  const text = selected.join('\n');
  if (!text.trim()) throw new Error('Select a nonempty passage.');
  return text;
}

export function selectPaperText(pages: PaperPage[], range: PaperRange): PaperSelection {
  return {...range, excerptHash: textHash(excerpt(pages, range))};
}

export function reopenPaperText(pages: PaperPage[], selection: PaperSelection): string {
  const text = excerpt(pages, selection);
  if (textHash(text) !== selection.excerptHash) throw new Error('The selected excerpt does not match its saved hash.');
  return text;
}

interface Measurement {
  pool: SourcePin;
  basis: string;
  coverage: string;
  aggregation: string;
  fractionOf?: {component: SourcePin; total: SourcePin};
}
interface Observation {
  origin: 'reported' | 'derived';
  experiment: SourcePin;
  comparison: {interventionGroup: string; comparatorGroup: string};
  measurement: SourcePin;
  unit: string;
  value?: number;
  reported?: {state: string; source: SourcePin; symbol: string; cell: PaperSelection; contextSelections?: PaperSelection[]};
  derivation?: {model: SourcePin; inputs: Record<string, SourcePin>};
}

class PaperReviewError extends Error {
  readonly status = 422;
}

const base = 'https://computable-lab.com/schema/computable-lab/';

/** Reopen scientific evidence through the actor's current read view and immutable revisions. */
export class PaperEvidenceReader {
  constructor(private reads: SourceReadService, private versions: SourceVersions) {}

  private async pinned<T>(view: ReadView, pin: SourcePin, type: string): Promise<T> {
    if (pin?.type !== type || !pin.contentHash || !pin.revisionRef) throw new SourceUnavailable();
    const {payload} = await this.versions.recordVersion(pin, view, new Set([base + type + '.schema.yaml']));
    return payload as T;
  }

  private async withView<T>(work: (view: ReadView) => Promise<T>): Promise<T> {
    const view = await this.reads.view();
    const result = await work(view);
    const current = await this.reads.view();
    if (view.commit !== current.commit || canonical([...view.ids].sort()) !== canonical([...current.ids].sort())) throw new SourceUnavailable();
    return result;
  }

  readSelection(source: SourcePin, selection: PaperSelection): Promise<string> {
    return this.withView(async view => {
      const paper = await this.pinned<{extractedText: PaperPage[]}>(view, source, 'paper-source');
      return reopenPaperText(paper.extractedText, selection);
    });
  }

  /** Replay this specific estimation method, including its comparison and denominator contract. */
  replayShareFold(ref: SourcePin): Promise<number> {
    return this.withView(async view => {
      const readObservation = (pin: SourcePin) => this.pinned<Observation>(view, pin, 'paper-observation');
      const readMeasure = (pin: SourcePin) => this.pinned<Measurement>(view, pin, 'measurement-definition');
      const derived = await readObservation(ref);
      const recipe = derived.derivation;
      if (derived.origin !== 'derived' || !recipe || !/^DM-share-fold-from-abundances(?:-[a-f0-9]{24})?$/.test(recipe.model.id))
        throw new PaperReviewError('Expected a share-fold derivation.');
      const model = await this.pinned<DerivationModel>(view, recipe.model, 'derivation-model');
      const expected = loadSeedModel('schema/knowledge/derivation-models/DM-share-fold-from-abundances.yaml');
      const requirements = model.comparisonRequirements;
      if (model.id!==recipe.model.id || !requirements || model.version !== expected.version || canonical(model.steps) !== canonical(expected.steps)
          || canonical(model.inputs) !== canonical(expected.inputs) || canonical(model.output) !== canonical(expected.output)
          || canonical(requirements) !== canonical(expected.comparisonRequirements)) throw new PaperReviewError('Unsupported share-fold model revision.');
      const componentRef = recipe.inputs.componentFold, totalRef = recipe.inputs.totalFold;
      if (Object.keys(recipe.inputs).length !== 2 || !componentRef || !totalRef || componentRef.id === totalRef.id)
        throw new PaperReviewError('Two distinct source observations are required.');
      const component = await readObservation(componentRef), total = await readObservation(totalRef);
      const share = await readMeasure(derived.measurement);
      if (!share.fractionOf || canonical(share.fractionOf.component) !== canonical(component.measurement)
          || canonical(share.fractionOf.total) !== canonical(total.measurement)
          || component.measurement.id === total.measurement.id)
        throw new PaperReviewError('The operands do not define the reviewed share.');
      const experiment = await this.pinned<{groups: Record<string, unknown>}>(view, derived.experiment, 'source-experiment');
      const {interventionGroup, comparatorGroup} = derived.comparison;
      if (interventionGroup === comparatorGroup || !Object.hasOwn(experiment.groups, interventionGroup)
          || !Object.hasOwn(experiment.groups, comparatorGroup)) throw new PaperReviewError('Invalid comparison groups.');
      const componentMeasure = await readMeasure(component.measurement);
      await this.pinned(view, share.pool, 'semantic-object');
      if (derived.unit !== requirements.unit || share.basis !== requirements.basis || share.aggregation !== requirements.outputAggregation)
        throw new PaperReviewError('The output definition is incompatible with the model.');
      const numeric = async (obs: Observation, measure: Measurement) => {
        if (canonical(obs.experiment) !== canonical(derived.experiment) || canonical(obs.comparison) !== canonical(derived.comparison)
            || canonical(measure.pool) !== canonical(share.pool) || measure.basis !== share.basis || measure.coverage !== share.coverage
            || measure.aggregation !== requirements.operandAggregation || obs.unit !== derived.unit)
          throw new PaperReviewError('Incompatible measurement pool, basis, coverage, aggregation, or comparison.');
        const reported = obs.reported;
        if (obs.origin !== 'reported' || reported?.state !== 'numeric' || typeof obs.value !== 'number' || !Number.isFinite(obs.value) || obs.value <= 0)
          throw new PaperReviewError('A positive reported abundance fold change is required.');
        const paper = await this.pinned<{extractedText: PaperPage[]}>(view, reported.source, 'paper-source');
        // This recipe consumes literal, positive treated/control fold changes. Other
        // encodings (e.g. signed reciprocal fold decreases) need an explicit conversion.
        if (!/^\+?(?:\d+(?:\.\d*)?|\.\d+)(?:[Ee][+-]?\d+)?$/.test(reported.symbol) || Number(reported.symbol) !== obs.value)
          throw new PaperReviewError('The reported cell must encode the reviewed abundance fold change.');
        if (reopenPaperText(paper.extractedText, reported.cell) !== reported.symbol)
          throw new PaperReviewError('The reported symbol differs from the source cell.');
        for (const selection of reported.contextSelections ?? []) reopenPaperText(paper.extractedText, selection);
        return obs.value;
      };
      const totalMeasure = await readMeasure(total.measurement);
      const result = new DerivationEngine(new StandardOperatorRegistry()).run(model, {
        componentFold: await numeric(component, componentMeasure), totalFold: await numeric(total, totalMeasure),
      });
      if (!result.ok) throw new PaperReviewError(result.reason);
      if (typeof result.output !== 'number' || derived.value !== result.output)
        throw new PaperReviewError('Replayed value differs from the saved observation.');
      return result.output;
    });
  }
}
