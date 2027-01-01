import { createHash, randomUUID } from 'node:crypto';
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { parse, stringify } from 'yaml';
import { z } from 'zod';
import { roles } from './PaperClaimExtraction.js';
import { PaperInputError } from './PaperAcquisition.js';

const prefixList = z.array(z.string().trim().regex(/^[a-z][a-z0-9_.-]{0,39}$/i)).min(1).max(24);

export function paperRole(type: string, role: string) {
  const map = Object.hasOwn(roles, type) ? roles[type] : undefined;
  return map && Object.hasOwn(map, role) ? map[role] : undefined;
}

export function parsePrefixes(value: unknown): string[] {
  if (Array.isArray(value) && value.length === 1 && value[0] === '*') return ['*'];
  const valid = prefixList.safeParse(value);
  if (!valid.success) throw new PaperInputError('Enter 1–24 ontology prefixes, such as CHEBI, GO or local.');
  return [...new Set(valid.data.map(p => p.toUpperCase()))].map(p => p === 'LOCAL' ? 'local' : p);
}

export class PaperOntologySettings {
  constructor(private dataDir: string) {}

  // A file per role lets two settings screens update unrelated defaults independently.
  private path(actor: string, type: string, role: string) {
    if (!paperRole(type, role)) throw new PaperInputError('Unknown paper object type or semantic role.');
    const key = createHash('sha256').update(JSON.stringify([actor, type, role])).digest('hex');
    return join(this.dataDir, 'preferences', 'paper-intake', key + '.yaml');
  }

  async prefixes(actor: string, type: string, role: string) {
    const path = this.path(actor, type, role);
    try {
      return parsePrefixes(parse(await readFile(path, 'utf8')));
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== 'ENOENT') throw err;
      return paperRole(type, role)!.prefixes;
    }
  }

  async vocabulary(actor: string): Promise<typeof roles> {
    const effective = structuredClone(roles);
    await Promise.all(Object.entries(effective).flatMap(([type, definitions]) =>
      Object.entries(definitions).map(async ([role, definition]) => {
        definition.prefixes = await this.prefixes(actor, type, role);
      })));
    return effective;
  }

  async set(actor: string, type: string, role: string, prefixes: unknown) {
    const path = this.path(actor, type, role);
    if (prefixes === null) {
      await rm(path, { force: true });
    } else {
      const values = parsePrefixes(prefixes);
      await mkdir(join(this.dataDir, 'preferences', 'paper-intake'), { recursive: true });
      const temp = path + '.' + randomUUID();
      try {
        await writeFile(temp, stringify(values), { mode: 0o600 });
        await rename(temp, path);
      } finally {
        await rm(temp, { force: true });
      }
    }
    return this.prefixes(actor, type, role);
  }
}

/** Normalize typography for lookup while keeping the paper's words on its binding. */
export function paperLookupText(value: string) {
  const text = value.trim().replace(/[‐‑‒–—−]/g, '-').replace(/ω/gi, 'omega');
  const family = /^(?:omega\s*-?\s*(\d{1,2})(?:\s+(?:fatty acids?|PUFAs?))?|n\s*-\s*(\d{1,2})\s+(?:fatty acids?|PUFAs?))$/i.exec(text);
  return family ? 'omega-' + (family[1] ?? family[2]) + ' fatty acid' : text;
}
