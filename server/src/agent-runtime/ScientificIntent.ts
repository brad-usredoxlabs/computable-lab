import uses from './scientificUses.json' with {type:'json'};
import type {ToolDefinition} from '../ai/types.js';

export type IntendedUse = keyof typeof uses;
export interface ScientificIntent {
  intendedUse: IntendedUse;
  source: 'scientist' | 'model';
  originMessageId: string;
}

export function isIntendedUse(value:unknown): value is IntendedUse {
  return typeof value === 'string' && Object.hasOwn(uses,value);
}

// Only the server can supply this context. Browser input is limited to a use ID.
export const projectUse = Symbol('projectUse');
export function withIntendedUse(tool:ToolDefinition):ToolDefinition {
  const parameters=tool.function.parameters;
  return {...tool,function:{...tool.function,parameters:{...parameters,properties:{
    ...(parameters.properties as Record<string,unknown>),
    intendedUse:{type:'string',enum:Object.keys(uses),description:'Current goal of this instruction. Omit when unclear or unrelated.'},
  }}}};
}
export const intendedUseGuidance = [
  'For a scientific request, suggest intendedUse in agent_intent according to the immediate goal.',
  JSON.stringify(uses),
  'Distinguish tentative ideas, planning, and retrospective observations from requests to execute.',
  'Complexity does not imply maturity. A validation goal does not mean validation is complete.',
  'Honor a scientist-selected use. Retain a previous suggestion for a continuation unless the goal changes.',
  'This is descriptive context only. It grants no permission, satisfies no missing fact and changes no review requirements.',
].join(' ');
