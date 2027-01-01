import { mkdtempSync, mkdirSync, writeFileSync, rmSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, it } from 'vitest';
import { reviewInventory, scanTransactionInventory, loadInventoryPolicies } from './inventory.js';
const roots: string[] = [];
afterEach(() => { for (const root of roots.splice(0))
    rmSync(root, { recursive: true, force: true }); });
it('finds direct, bracketed, destructured and bound record writes rather than unrelated create methods', () => {
    const root = mkdtempSync(join(tmpdir(), 'transaction-inventory-'));
    roots.push(root);
    mkdirSync(join(root, 'server'));
    writeFileSync(join(root, 'server/tsconfig.json'), JSON.stringify({ compilerOptions: { target: 'ES2022', strict: true } }));
    const file = join(root, 'calls.ts');
    writeFileSync(file, `interface Store {get():void;getByPath():void;getWithValidation():void;list():void;create(x:unknown):void;update(x:unknown):void;delete(x:unknown):void;validate():void;lint():void;exists():void};declare const store:Store;store.create({});store['update']({});const {create:save}=store;save({});const remove=store.delete.bind(store);remove({});store.create.call(store,{});const other={create(){}};other.create();`);
    const sites = scanTransactionInventory(root, [file]).sites;
    expect(sites).toHaveLength(5);
    expect(sites.every(site => site.kind === 'record-write')).toBe(true);
    expect(sites.map(site => site.method)).toEqual(['create', 'update', 'create', 'delete', 'create']);
}, 30000);
it('refuses an inventoried site with no ownership and migration decision', () => {
    const site = { id: 'test', file: 'new/runtime.ts', line: 1, column: 1, kind: 'record-write' as const, method: 'create', receiver: 'store', symbol: 'save', call: 'store.create()', resolution: 'typed' as const };
    expect(() => reviewInventory([site], [])).toThrow(/No reviewed/);
    expect(reviewInventory([site], [{ prefix: 'new/', symbols:['save'], owner: 'authoring', boundary: 'one save', migration: 'phase-5-complete', notes: 'preserve actor' }])[0]).toMatchObject({ owner: 'authoring', migration: 'phase-5-complete', boundary: 'one save Entry: save.' });
});
it('keeps the complete source inventory synchronized with reviewed owners and boundaries', () => {
    const root = fileURLToPath(new URL('../../../', import.meta.url)), scan = scanTransactionInventory(root), reviewed = reviewInventory(scan.sites, loadInventoryPolicies(join(root, 'config/transactions/inventory-policy.json'))), saved = JSON.parse(readFileSync(join(root, 'specifications/transactions/write-inventory.json'), 'utf8'));
    expect(saved.sites).toEqual(reviewed);
    expect(saved.filesScanned).toBe(scan.files.length);
    expect(saved.filesWithSites).toBe(new Set(reviewed.map(site => site.file)).size);
}, 90000);

it('retains promisified Git calls, shell commands and dynamic adapter access as audit candidates', () => {
 const root=mkdtempSync(join(tmpdir(),'transaction-inventory-'));roots.push(root);mkdirSync(join(root,'server'));writeFileSync(join(root,'server/tsconfig.json'),JSON.stringify({compilerOptions:{target:'ES2022',strict:true}}));const file=join(root,'calls.ts');
 writeFileSync(file, `declare const execFileAsync: Function; declare const execSync: Function; execFileAsync('git', ['reset', '--hard']); execSync('git rev-parse HEAD'); interface Repo {getFile():void;fileExists():void;listFiles():void;createFile():void;updateFile():void;deleteFile():void;getHistory():void};declare const repo:Repo;declare const method:keyof Repo;repo[method]();`);
 const sites=scanTransactionInventory(root,[file]).sites;expect(sites.map(site=>site.kind)).toEqual(['git-process','git-process','repository-write']);expect(sites[2].resolution).toBe('candidate');
},30000);

it('requires a reviewed symbol for a new scientific or filesystem writer in an existing area',()=>{
 const policies=loadInventoryPolicies(fileURLToPath(new URL('../../../config/transactions/inventory-policy.json',import.meta.url)));
 const base={id:'new',file:'server/src/ingestion/NewWriter.ts',line:1,column:1,method:'create',receiver:'store',symbol:'save',call:'store.create()',resolution:'typed' as const};
 for(const kind of ['record-write','repository-write','filesystem-write'] as const)expect(()=>reviewInventory([{...base,kind}],policies)).toThrow(/No reviewed/);
});
