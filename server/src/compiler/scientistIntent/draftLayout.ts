import type { ScientistIntent, ScientistIntentUnresolvedFact } from './types.js';
import { defaultScientistIntentVocabulary } from './vocabulary.js';

export interface DraftContainer {
  id: string;
  label: string;
  mentions: Array<{
    actionIndex: number;
    action: string;
    role: 'source' | 'target' | 'labware';
    contents?: string;
    positions: string[];
    unresolved: string[];
  }>;
}

export function isDraftAddress(value: unknown): value is string {
  return typeof value === 'string' && /^[a-z]{1,2}[1-9]\d{0,2}$/i.test(value);
}

// A turn-local projection of proposed references only. No deck IDs, products,
// physical geometry, quantities or executable events cross this boundary.
export function projectDraftLayout(doc: ScientistIntent, facts: readonly ScientistIntentUnresolvedFact[]) {
  const containers = new Map<string, DraftContainer>();
  const vocabulary = defaultScientistIntentVocabulary();
  doc.actions.forEach((action, actionIndex) => {
    const contracts = vocabulary.argContracts(action.action);
    for (const role of ['source', 'target', 'labware'] as const) {
      // Match the serial pattern normalizer's destination alias. Never
      // borrow the destination name or its positions for a missing source.
      const alias = action.action === 'serial_dilution' && role === 'target' && !action.target?.trim();
      const label = (alias ? action.labware : action[role])?.trim();
      const domain = contracts.find((c) => c.name === role)?.domain;
      const domains = Array.isArray(domain) ? domain : [domain];
      const expected =
        role === 'source'
          ? action.expectedSourceDomain
          : role === 'target'
            ? (alias ? action.expectedLabwareDomain : action.expectedTargetDomain)
            : action.expectedLabwareDomain;
      if (!label || !domains.includes('labware') || (expected && expected !== 'labware')) continue;
      if (domains.length > 1 && expected !== 'labware') continue;
      // A labware alias cannot inherit coordinates from a separate destination.
      if (role === 'labware' && action.target) continue;
      const container: DraftContainer = containers.get(label) ?? {
        id: actionIndex + '-' + role,
        label,
        mentions: [],
      };
      const slot = role === 'source' ? 'sourceWells' : 'targetWells';
      const raw = contracts.some((c) => c.name === slot) ? action[slot] : undefined;
      const addresses = Array.isArray(raw) ? raw : raw ? [raw] : [];
      const blocked = facts.some(
        (f) => f.actionLocation?.actionIndex === actionIndex && f.actionLocation.argument === slot,
      );
      const positions: string[] = [],
        unresolved: string[] = [];
      for (const value of addresses) {
        if (!blocked && isDraftAddress(value)) positions.push(value.toUpperCase());
        else unresolved.push(value);
      }
      container.mentions.push({
        actionIndex,
        action: action.action,
        role,
        positions,
        unresolved,
        ...(role !== 'source' && action.material ? { contents: action.material } : {}),
      });
      containers.set(label, container);
    }
  });
  return [...containers.values()];
}
