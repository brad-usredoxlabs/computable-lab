/**
 * SHORTHAND-CHAT — shorthand drafting policy (product-side).
 *
 * Which chat surfaces draft events via the scientist-intent shorthand path is
 * DATA: the `surfaces:` list of config/drafting/shorthand-drafting.yaml (the
 * analysis-composition.yaml / workstate-composition.yaml precedent — loaded
 * PER call, never process-cached). The orchestrator gates the raw-events
 * refusal and the deterministic answer-fold on surface MEMBERSHIP read from
 * this file — zero surface-name literals in TypeScript (repo rule #1).
 *
 * ABSENT file/section ⇒ null ⇒ the shorthand path is off everywhere (the
 * legacy event_graph drafting stays). Present-but-malformed throws honestly.
 */

import { existsSync, readFileSync } from 'node:fs';
import { parse } from 'yaml';

const defaultPolicyPath = new URL('../../../config/drafting/shorthand-drafting.yaml', import.meta.url);

export interface ShorthandDraftingPolicy {
  /** Surface ids whose event drafting is shorthand-only — membership is DATA. */
  surfaces: string[];
  protocolStepRequest?: string;
  deferInventoryFor?: Array<'explore'|'design'>;
  compositionDrafting?: {
    repairReasons: string[];
    guidance: string;
    repairInstruction: string;
    status: string;
    failure: string;
    contextualRepairs: Array<{ reason: string; argument: string; contextArrayPaths: string[] }>;
  };
}

export function loadShorthandDraftingPolicy(
  policyPath: string | URL = defaultPolicyPath,
): ShorthandDraftingPolicy | null {
  const abs = typeof policyPath === 'string' && !policyPath.startsWith('file:')
    ? policyPath
    : policyPath;
  if (!existsSync(abs)) return null;
  let raw: unknown;
  try {
    raw = parse(readFileSync(abs, 'utf8'));
  } catch (error) {
    throw new Error(`shorthand drafting policy unreadable: ${error instanceof Error ? error.message : String(error)}`);
  }
  if (raw === undefined || raw === null) return null;
  if (typeof raw !== 'object' || Array.isArray(raw)) {
    throw new Error('shorthand drafting policy must be an object');
  }
  const surfaces = (raw as Record<string, unknown>).surfaces;
  if (surfaces === undefined || surfaces === null) return null;
  if (!Array.isArray(surfaces) || surfaces.length === 0 || !surfaces.every((s) => typeof s === 'string' && s.trim().length > 0)) {
    throw new Error('shorthand drafting policy: `surfaces` must be a non-empty string list');
  }
  const protocolStepRequest = (raw as Record<string, unknown>).protocolStepRequest;
  if (protocolStepRequest !== undefined) {
    if (typeof protocolStepRequest !== 'string' || !protocolStepRequest.startsWith('^') || !protocolStepRequest.endsWith('$'))
      throw new Error('protocolStepRequest must match a whole command');
    new RegExp(protocolStepRequest, 'i');
  }
  const composition = (raw as Record<string, unknown>).compositionDrafting;
  let compositionDrafting: ShorthandDraftingPolicy['compositionDrafting'];
  if (composition !== undefined) {
    const rule = composition as Record<string, unknown>;
    if (!rule || !Array.isArray(rule.repairReasons) || !rule.repairReasons.length || !rule.repairReasons.every(reason => typeof reason === 'string' && reason.trim()) ||
        !['guidance', 'repairInstruction', 'status', 'failure'].every(key => typeof rule[key] === 'string' && (rule[key] as string).trim())) {
      throw new Error('shorthand drafting policy: compositionDrafting requires repairReasons, guidance, repairInstruction, status and failure');
    }
    compositionDrafting = {
      repairReasons: rule.repairReasons as string[], guidance: rule.guidance as string,
      repairInstruction: rule.repairInstruction as string, status: rule.status as string, failure: rule.failure as string,
      contextualRepairs: [],
    };
    const contextual = rule.contextualRepairs ?? [];
    if (!Array.isArray(contextual) || !contextual.every(entry => entry && typeof entry === 'object' &&
      typeof entry.reason === 'string' && typeof entry.argument === 'string' && Array.isArray(entry.contextArrayPaths) &&
      entry.contextArrayPaths.every((path: unknown) => typeof path === 'string' && path.trim()))) {
      throw new Error('shorthand drafting policy: contextualRepairs requires reason, argument and contextArrayPaths');
    }
    compositionDrafting.contextualRepairs = contextual;
  }
  const uses = (raw as Record<string, unknown>).deferInventoryFor;
  if (uses !== undefined && (!Array.isArray(uses) || !uses.every(use=>use==='explore'||use==='design'))) {
    throw new Error('shorthand drafting policy: deferInventoryFor only accepts explore and design');
  }
  return { ...(protocolStepRequest ? {protocolStepRequest} : {}), ...(uses ? {deferInventoryFor:uses} : {}), surfaces: surfaces.map((s) => String(s).trim()), ...(compositionDrafting ? { compositionDrafting } : {}) };
}

/** Read only the context paths declared for extraction repair; no scientific defaults. */
export function shorthandRepairContext(context: unknown, policy: NonNullable<ShorthandDraftingPolicy['compositionDrafting']>): Record<string, unknown> {
  return Object.fromEntries(policy.contextualRepairs.flatMap(rule => rule.contextArrayPaths.map(path => [path,
    path.split('.').reduce<unknown>((value, key) => value && typeof value === 'object' ? (value as Record<string, unknown>)[key] : undefined, context),
  ])));
}

/** Membership gate the orchestrator calls — no branch on a surface literal. */
export function surfaceDraftsShorthand(
  surface: string | undefined,
  policyPath?: string | URL,
): boolean {
  if (!surface) return false;
  const policy = loadShorthandDraftingPolicy(policyPath);
  if (!policy) return false;
  return policy.surfaces.includes(surface);
}
