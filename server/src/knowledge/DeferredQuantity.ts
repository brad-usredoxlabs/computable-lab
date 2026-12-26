import { z } from 'zod';
import { calculationUnit } from '../compiler/derive/quantityLexicon.js';
import { defaultScientistIntentVocabulary } from '../compiler/scientistIntent/vocabulary.js';
import { parseShorthandForChat } from '../ai/shorthandChat.js';
import { object } from '../revisions/RecordRevisionService.js';
import { invalid } from './KnowledgeRecords.js';
import { quantity, plannedSlot } from './Formula.js';

type Slot = z.infer<typeof plannedSlot>;
export function checkSlot(slot: Slot, target: string, outputUnit: string) {
  let doc;
  try {
    doc = parseShorthandForChat(slot.shorthand);
  } catch {
    return invalid('Review the original action before planning this quantity.');
  }
  const action = doc.actions[slot.actionIndex];
  const field = slot.argument;
  if (
    !action ||
    target !== [action.action, slot.actionIndex + 1, field].join(' · ') ||
    !defaultScientistIntentVocabulary()
      .argContracts(action.action)
      .some((c) => c.name === field && c.kind === 'quantity') ||
    calculationUnit(field) !== slot.unit ||
    field in action ||
    field in object(action.params)
  )
    return invalid('Choose an open quantity on the original action.');
  quantity({ value: 1, unit: outputUnit }, slot.unit);
  return action;
}

// A resolved parameter is still subject to the normal event compiler and review.
export function previewSlot(slot: Slot, target: string, result: unknown) {
  const { value, unit } = object(result);
  if (typeof value !== 'number' || typeof unit !== 'string') return;
  const action = checkSlot(slot, target, unit);
  const converted = quantity({ value, unit }, slot.unit).value;
  if (!Number.isFinite(converted) || converted <= 0) return;
  return { ...action, [slot.argument]: converted };
}
