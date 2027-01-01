import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, vi } from 'vitest';
import { PaperOntologySettings, paperLookupText } from './PaperOntologySettings.js';
import { createResolveSpine } from '../../resolve/ResolveSpine.js';

it('persists independent actor and role defaults and restores the shipped vocabulary', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'paper-ontology-test-'));
  const prefs = new PaperOntologySettings(dir);
  try {
    await prefs.set('a', 'defined_quantity', 'numerator', ['ncit', 'NCIT', 'local']);
    const resumed = new PaperOntologySettings(dir);
    expect(await resumed.prefixes('a', 'defined_quantity', 'numerator')).toEqual(['NCIT', 'local']);
    expect(await resumed.prefixes('a', 'defined_quantity', 'denominator')).toEqual(['CHEBI', 'local']);
    expect(await resumed.prefixes('b', 'defined_quantity', 'numerator')).toEqual(['CHEBI', 'local']);
    await expect(prefs.set('a', 'defined_quantity', 'numerator', ['*', 'NCIT'])).rejects.toThrow('prefixes');
    await expect(prefs.set('a', 'defined_quantity', 'typo', ['CL'])).rejects.toThrow('Unknown');
    expect(await prefs.set('a', 'defined_quantity', 'numerator', ['*'])).toEqual(['*']);
    expect(await prefs.set('a', 'defined_quantity', 'numerator', null)).toEqual(['CHEBI', 'local']);
  } finally { await rm(dir, {recursive:true, force:true}); }
});

it('puts an exact fatty acid class ahead of full-text derivatives and scopes remote calls', async () => {
  const urls: URL[] = [];
  vi.stubGlobal('fetch', async (input: string) => {
    const url = new URL(input);
    urls.push(url);
    const docs = url.searchParams.get('exact') === 'true'
      ? [{obo_id:'CHEBI:36009', label:'omega-6 fatty acid'}]
      : [{obo_id:'CHEBI:140950', label:'fatty acid 18:3-omega-3omega-6'}];
    return Response.json({response:{docs}});
  });
  try {
    expect(paperLookupText('n-3 PUFA')).toBe('omega-3 fatty acid');
    expect(paperLookupText('ω−6 fatty acids')).toBe('omega-6 fatty acid');
    const resolver = createResolveSpine({exactOntologyMatches:true});
    const hits = await resolver.resolve('omega-6 fatty acid', {limit:1, namespaces:['CHEBI','local']});
    expect(hits[0]?.curie).toBe('CHEBI:36009');
    expect(urls).toHaveLength(2);
    expect(urls.every(url => url.searchParams.get('ontology') === 'chebi')).toBe(true);
    await resolver.resolve('private local term', {namespaces:['local']});
    expect(urls).toHaveLength(2);
  } finally { vi.unstubAllGlobals(); }
});
