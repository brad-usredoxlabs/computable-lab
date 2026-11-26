import {readFileSync} from 'node:fs';
import {parse} from 'yaml';
import type {RuntimeTask} from '../agent-runtime/types.js';

/** Installation metadata only. Scientific readiness requires the native reader. */
export function taskJourneyDefinition(task:RuntimeTask):string|undefined {
 const components=task.actions.map(action=>action.adapterId);
 if(components.some(id=>['sequence-library','dna-alignment','oligo-comparison','sequence-regions','primer-design','sequence-specificity'].includes(id??'')))return 'genomics';
 components.push(...(task.composition?.steps.map(step=>step.component)??[]));
 if(!components.length)return undefined;
 const declaration=parse(readFileSync(new URL('../../../config/journey/presentation/controller.yaml',import.meta.url),'utf8'));
 return components.every(id=>id&&Object.hasOwn(declaration.steps,id))?'controller':undefined;
}
