import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';
import { readFileSync, writeFileSync } from 'node:fs';
import { inventoryRoots, loadInventoryPolicies, reviewInventory, scanTransactionInventory } from '../transactions/inventory.js';
const root = fileURLToPath(new URL('../../../', import.meta.url)), path = resolve(root, 'specifications/transactions/write-inventory.json');
const mode = process.argv[2];
if (!['--check', '--write'].includes(mode ?? ''))
    throw new Error('Usage: transactionInventory.ts --check|--write');
const scanned = scanTransactionInventory(root), sites = reviewInventory(scanned.sites, loadInventoryPolicies(resolve(root, 'config/transactions/inventory-policy.json')));
const inventory = { version: 1, roots: inventoryRoots, excludes: ['node_modules', 'dist', '*.test.*', '*.spec.*', 'fixtures', '__tests__', 'e2e', 'test', 'tests', '*.d.ts'], filesScanned: scanned.files.length, filesWithSites: new Set(sites.map(site => site.file)).size, counts: Object.fromEntries([...new Set(sites.map(site => site.kind))].sort().map(kind => [kind, sites.filter(site => site.kind === kind).length])), sites };
const output = JSON.stringify(inventory, null, 2) + '\n';
if (mode === '--write')
    writeFileSync(path, output);
else if (readFileSync(path, 'utf8') !== output)
    throw new Error('Transaction inventory changed. Review new/changed entry points and ownership policy, then regenerate with transactions:inventory:update.');
console.log(JSON.stringify({ mode, filesScanned: inventory.filesScanned, filesWithSites: inventory.filesWithSites, counts: inventory.counts }));
