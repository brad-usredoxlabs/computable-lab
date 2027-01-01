import { readFileSync } from 'node:fs';
import { isDeepStrictEqual } from 'node:util';
import { parse } from 'yaml';
import { describe, expect, it } from 'vitest';
import { defaultScientistIntentVocabulary } from '../compiler/scientistIntent/vocabulary.js';
import { parseShorthandForChat } from '../ai/shorthandChat.js';
import { normalizeScientistIntent } from '../compiler/scientistIntent/normalizeScientistIntent.js';
const vocabulary = defaultScientistIntentVocabulary();
const values = (parse(readFileSync(new URL('../../../test-prompts/contracts/field-values.yaml', import.meta.url), 'utf8')) as {
    values: Record<string, unknown>;
}).values;
const cases = vocabulary.verbs().flatMap(verb => vocabulary.argContracts(verb).map(arg => ({ verb, argument: arg.name, value: arg.kind === 'wellset' ? vocabulary.wellsetValueTokens()[0] : values[arg.name] })));
const unsupported = (parse(readFileSync(new URL('../../../config/drafting/unrealized-arguments.yaml', import.meta.url), 'utf8')) as {
    unsupported: Record<string, Record<string, string>>;
}).unsupported;
function contains(value: unknown, expected: unknown): boolean {
    if (isDeepStrictEqual(value, expected))
        return true;
    if (Array.isArray(expected))
        return expected.every(entry => contains(value, entry));
    return value !== null && typeof value === 'object' && Object.values(value).some(child => contains(child, expected));
}
describe('shared field contract: every declared argument', () => {
    it('keeps unsupported-field declarations joined to real vocabulary slots', () => {
        for (const [verb, arguments_] of Object.entries(unsupported)) {
            expect(vocabulary.verbs()).toContain(verb);
            for (const [argument, message] of Object.entries(arguments_)) {
                expect(vocabulary.argContracts(verb).map(contract => contract.name)).toContain(argument);
                expect(message.trim().length).toBeGreaterThan(0);
            }
        }
    });
    it.each(cases)('$verb / $argument survives lift/parse and normalization or has an explicit diagnostic', ({ verb, argument, value }) => {
        expect(value, `Declare a test value for ${verb}.${argument}`).toBeDefined();
        const doc = parseShorthandForChat(JSON.stringify({ intentId: 'field-contract', actions: [{ action: verb, [argument]: value }] }));
        expect((doc.actions[0] as Record<string, unknown>)[argument], `parse lost ${verb}.${argument}`).toEqual(value);
        const normalized = normalizeScientistIntent(doc);
        const diagnostic = normalized.clarifications?.some(fact => fact.reason === 'unrealized-declared-argument' && fact.actionLocation?.argument === argument && fact.actionLocation.actionIndex === 0 && fact.actionLocation.action === verb && fact.message);
        expect(contains([normalized.candidateEvents, normalized.protocolIntent], value) || diagnostic, `normalize lost ${verb}.${argument}`).toBe(true);
    });
});
