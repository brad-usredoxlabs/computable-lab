import { it, expect } from 'vitest';
import { installedContext } from './author.js';
import { describeWrite } from './source.js';

it('publishes valid examples for every writable JSON field, including update-only fields', () => {
  const context = installedContext(false);
  for (const [name, contract] of context.creations!) {
    const write = describeWrite(name, contract);
    for (const field of [...(contract.write?.json ?? []), ...(contract.changeRule?.updateJson ?? [])]) {
      const value = write.jsonExamples?.[field];
      expect(value, name + '.' + field).toBeDefined();
      expect(contract.checkField!(field, value), name + '.' + field).toBeUndefined();
    }
  }
});
