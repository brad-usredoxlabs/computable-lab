import { it, expect } from 'vitest';
import { registry, types } from './registry.js';
it('separates document types from collection purposes and permits local types', () => {
  expect(types.get('textbook')).toBe('Reference works');
  expect(types.has('corpus_example')).toBe(false);
  expect(registry({ families: { Lab: ['other', 'course_reader'] } }).get('course_reader')).toBe('Lab');
  expect(() => registry({ families: { A: ['other'], B: ['other'] } })).toThrow(/Duplicate/);
});
