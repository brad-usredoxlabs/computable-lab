import ts from 'typescript';
import { createHash } from 'node:crypto';
import { relative, resolve } from 'node:path';
import { readFileSync } from 'node:fs';
export type InventoryKind = 'record-write' | 'repository-write' | 'filesystem-read' | 'filesystem-write' | 'git-process' | 'git-publication';
export interface InventorySite {
    id: string;
    file: string;
    line: number;
    column: number;
    kind: InventoryKind;
    method: string;
    receiver: string;
    symbol: string;
    call: string;
    resolution: 'typed' | 'candidate';
}
export interface InventoryPolicy {
    prefix: string;
    symbols?: string[];
    kinds?: InventoryKind[];
    owner: string;
    boundary: string;
    migration: string;
    notes: string;
}
export interface ReviewedInventorySite extends InventorySite {
    owner: string;
    boundary: string;
    migration: string;
    notes: string;
}
const recordShape = ['get', 'getByPath', 'getWithValidation', 'list', 'create', 'update', 'delete', 'validate', 'lint', 'exists'];
const repoShape = ['getFile', 'fileExists', 'listFiles', 'createFile', 'updateFile', 'deleteFile', 'getHistory'];
const storeWrites = new Set(['create', 'update', 'delete']);
const repoWrites = new Set(['createFile', 'updateFile', 'deleteFile', 'commitFiles']);
const fsReads = new Set(['readFile', 'readFileSync', 'createReadStream', 'readdir', 'readdirSync', 'opendir', 'open', 'openSync', 'read', 'readSync', 'readv', 'readvSync']);
const fsWrites = new Set(['writeFile', 'writeFileSync', 'appendFile', 'appendFileSync', 'createWriteStream', 'rename', 'renameSync', 'unlink', 'unlinkSync', 'rm', 'rmSync', 'copyFile', 'cp', 'write', 'writev', 'truncate', 'truncateSync', 'symlink', 'symlinkSync', 'link', 'linkSync', 'copyFileSync', 'cpSync', 'writeSync', 'writevSync', 'ftruncate', 'ftruncateSync', 'rmdir', 'rmdirSync', 'mkdir', 'mkdirSync', 'mkdtemp', 'mkdtempSync']);
export const inventoryRoots = ['server/src', 'server/scripts', 'scripts', 'app/src'] as const;
const excluded = (file: string) => /\.(?:test|spec)\.[^.]+$/.test(file) || /(?:^|\/)(?:node_modules|dist|fixtures|__tests__|e2e|test|tests)(?:\/|$)/.test(file) || file.endsWith('.d.ts');
function member(expression: ts.Expression): {
    receiver: ts.Expression;
    method: string;
} | undefined {
    if (ts.isPropertyAccessExpression(expression))
        return { receiver: expression.expression, method: expression.name.text };
    if (ts.isElementAccessExpression(expression) && expression.argumentExpression && ts.isStringLiteralLike(expression.argumentExpression))
        return { receiver: expression.expression, method: expression.argumentExpression.text };
    return undefined;
}
function enclosing(node: ts.Node, sf: ts.SourceFile): string {
    for (let current: ts.Node | undefined = node.parent; current; current = current.parent) {
        if (ts.isMethodDeclaration(current) || ts.isFunctionDeclaration(current)) {
            const name = current.name?.getText(sf);
            if (name) {
                const owner = ts.isClassDeclaration(current.parent) ? current.parent.name?.text : undefined;
                return owner ? owner + '.' + name : name;
            }
        }
        if ((ts.isArrowFunction(current) || ts.isFunctionExpression(current)) && (ts.isVariableDeclaration(current.parent) || ts.isPropertyAssignment(current.parent)))
            return current.parent.name.getText(sf);
    }
    return '<module>';
}
/** Type-aware enumeration plus explicit candidates. This never executes application code. */
export function scanTransactionInventory(root: string, onlyFiles?: string[]): {
    files: string[];
    sites: InventorySite[];
} {
    root = resolve(root);
    const config = ts.readConfigFile(resolve(root, 'server/tsconfig.json'), ts.sys.readFile);
    if (config.error)
        throw new Error(ts.flattenDiagnosticMessageText(config.error.messageText, '\n'));
    const parsed = ts.parseJsonConfigFileContent(config.config, ts.sys, resolve(root, 'server'));
    const files = (onlyFiles ?? inventoryRoots.flatMap(directory => ts.sys.readDirectory(resolve(root, directory), ['.ts', '.tsx', '.mts', '.js', '.mjs', '.cjs'], ['**/node_modules/**', '**/dist/**']))).map(file => resolve(root, file)).filter(file => !excluded(relative(root, file))).sort();
    const program = ts.createProgram(files, { ...parsed.options, allowJs: true, checkJs: false, jsx: ts.JsxEmit.ReactJSX, noEmit: true }), checker = program.getTypeChecker();
    type Target = {
        kind: InventoryKind;
        method: string;
        receiver: string;
        resolution: 'typed' | 'candidate';
    };
    const aliases = new Map<ts.Symbol, Target>(), sites: InventorySite[] = [], duplicates = new Map<string, number>();
    const symbol = (node: ts.Node) => { let value = checker.getSymbolAtLocation(node); if (value && (value.flags & ts.SymbolFlags.Alias))
        value = checker.getAliasedSymbol(value); return value; };
    const target = (expression: ts.Expression, sf: ts.SourceFile): Target | undefined => {
        if (ts.isIdentifier(expression)) {
            const key = symbol(expression);
            return key ? aliases.get(key) : undefined;
        }
        const value = member(expression);
        if (!value) {
            if (ts.isElementAccessExpression(expression)) {
                const props = new Set(checker.getTypeAtLocation(expression.expression).getProperties().map(property => property.name));
                if (recordShape.every(key => props.has(key)))
                    return { kind: 'record-write', method: '<dynamic>', receiver: expression.expression.getText(sf), resolution: 'candidate' };
                if (repoShape.every(key => props.has(key)))
                    return { kind: 'repository-write', method: '<dynamic>', receiver: expression.expression.getText(sf), resolution: 'candidate' };
            }
            return undefined;
        }
        const { receiver, method } = value, props = new Set(checker.getTypeAtLocation(receiver).getProperties().map(property => property.name)), text = receiver.getText(sf);
        if (storeWrites.has(method) && (recordShape.every(key => props.has(key)) || /(?:^|\.)(?:store|recordStore|backing)$/.test(text)))
            return { kind: 'record-write', method, receiver: text, resolution: recordShape.every(key => props.has(key)) ? 'typed' : 'candidate' };
        if (repoWrites.has(method))
            return { kind: 'repository-write', method, receiver: text, resolution: repoShape.every(key => props.has(key)) || method === 'commitFiles' ? 'typed' : 'candidate' };
        if (['add', 'commit', 'push', 'pull', 'merge', 'rebase', 'raw', 'reset', 'checkout', 'rm', 'mv', 'init', 'clone', 'fetch', 'addConfig', 'addRemote', 'removeRemote'].includes(method) && ['add', 'commit', 'status', 'revparse', 'push', 'pull'].every(key => props.has(key)))
            return { kind: 'git-publication', method, receiver: text, resolution: 'typed' };
        return undefined;
    };
    const sources = files.map(file => program.getSourceFile(file)).filter((file): file is ts.SourceFile => Boolean(file));
    // Preserve direct/destructured/bound method aliases instead of losing the call
    // merely because it is no longer spelled ctx.store.create(...).
    for (let pass = 0; pass < 2; pass++)
        for (const sf of sources) {
            const visit = (node: ts.Node) => {
                if (ts.isVariableDeclaration(node) && node.initializer) {
                    if (ts.isIdentifier(node.name)) {
                        let init = node.initializer;
                        if (ts.isCallExpression(init) && member(init.expression)?.method === 'bind')
                            init = member(init.expression)!.receiver;
                        const resolved = target(init, sf), key = symbol(node.name);
                        if (resolved && key)
                            aliases.set(key, resolved);
                    }
                    else if (ts.isObjectBindingPattern(node.name))
                        for (const item of node.name.elements) {
                            const name = item.propertyName ?? item.name;
                            if (!ts.isIdentifier(item.name))
                                continue;
                            const synthetic = ts.factory.createPropertyAccessExpression(node.initializer, name.getText(sf)), resolved = target(synthetic, sf), key = symbol(item.name);
                            if (resolved && key)
                                aliases.set(key, resolved);
                        }
                }
                ts.forEachChild(node, visit);
            };
            visit(sf);
        }
    for (const sf of sources) {
        const file = relative(root, sf.fileName).replaceAll('\\', '/');
        const visit = (node: ts.Node) => {
            if (ts.isCallExpression(node)) {
                let resolved = target(node.expression, sf);
                const value = member(node.expression);
                if (value && ['call', 'apply'].includes(value.method))
                    resolved = target(value.receiver, sf);
                const signature = checker.getResolvedSignature(node), declaration = signature?.getDeclaration(), declarationFile = declaration?.getSourceFile().fileName.replaceAll('\\', '/') ?? '';
                const calledName = value?.method ?? (ts.isIdentifier(node.expression) ? node.expression.text : '');
                if (!resolved && declaration && ts.isMethodSignature(declaration) && ts.isInterfaceDeclaration(declaration.parent) && declaration.parent.name.text === 'RecordStore' && storeWrites.has(declaration.name.getText()))
                    resolved = { kind: 'record-write', method: declaration.name.getText(), receiver: '<method-reference>', resolution: 'typed' };
                if (!resolved && /\/@types\/node\/fs(?:\/promises)?\.d\.ts$/.test(declarationFile)) {
                    const original = declaration && 'name' in declaration ? (declaration.name as ts.Node | undefined)?.getText() : calledName;
                    const name = original ?? calledName;
                    if (['open', 'openSync'].includes(name)) {
                        const flags = node.arguments[1], readOnly = flags && ts.isStringLiteralLike(flags) && ['r', 'rs', 'sr'].includes(flags.text);
                        resolved = { kind: readOnly ? 'filesystem-read' : 'filesystem-write', method: name, receiver: value?.receiver.getText(sf) ?? '<import>', resolution: readOnly ? 'typed' : 'candidate' };
                    }
                    else if (fsReads.has(name))
                        resolved = { kind: 'filesystem-read', method: name, receiver: value?.receiver.getText(sf) ?? '<import>', resolution: 'typed' };
                    else if (fsWrites.has(name))
                        resolved = { kind: 'filesystem-write', method: name, receiver: value?.receiver.getText(sf) ?? '<import>', resolution: 'typed' };
                }
                if (!resolved && /exec|spawn/i.test(calledName) && node.arguments[0] && (ts.isStringLiteralLike(node.arguments[0]) || ts.isNoSubstitutionTemplateLiteral(node.arguments[0])) && (/^(?:.*\/)?git$/.test(node.arguments[0].text) || /^\s*git\s/.test(node.arguments[0].text)))
                    resolved = { kind: 'git-process', method: calledName, receiver: value?.receiver.getText(sf) ?? '<import>', resolution: 'typed' };
                // Binding is not a mutation; the later invocation is recorded through aliases.
                if (value?.method === 'bind')
                    resolved = undefined;
                if (resolved) {
                    const fullCall = node.getText(sf).replace(/\s+/g, ' '), owner = enclosing(node, sf), digest = createHash('sha256').update(JSON.stringify([file, owner, resolved.kind, resolved.method, fullCall])).digest('hex').slice(0, 20), ordinal = duplicates.get(digest) ?? 0;
                    duplicates.set(digest, ordinal + 1);
                    const position = sf.getLineAndCharacterOfPosition(node.getStart(sf));
                    sites.push({ id: digest + '-' + ordinal, file, line: position.line + 1, column: position.character + 1, ...resolved, symbol: owner, call: fullCall.slice(0, 240) });
                }
            }
            ts.forEachChild(node, visit);
        };
        visit(sf);
    }
    return { files: files.map(file => relative(root, file).replaceAll('\\', '/')), sites };
}
export function reviewInventory(sites: InventorySite[], policies: InventoryPolicy[]): ReviewedInventorySite[] {
    return sites.map(site => { const policy = policies.find(rule => site.file.startsWith(rule.prefix)&&(!rule.symbols||rule.symbols.includes(site.symbol))&&(!rule.kinds||rule.kinds.includes(site.kind))); if (!policy || (['record-write','repository-write','git-process','git-publication','filesystem-write'].includes(site.kind)&&(policy.migration==='phase-5-external-or-declared-reader'||(!policy.symbols&&policy.prefix.endsWith('/')&&!['server/src/repo/','server/src/store/','server/src/test-support/','server/src/contracts/','server/src/jsonld-index/'].includes(policy.prefix)))) || ![policy.owner, policy.boundary, policy.migration, policy.notes].every(value => value.trim()))
        throw new Error('No reviewed ownership/boundary policy for ' + site.file); return { ...site, owner: policy.owner, boundary: policy.boundary + ' Entry: ' + site.symbol + '.', migration: policy.migration, notes: policy.notes }; });
}
export function loadInventoryPolicies(path: string): InventoryPolicy[] {
    const general=JSON.parse(readFileSync(path,'utf8')) as InventoryPolicy[];
    const writers=JSON.parse(readFileSync(resolve(path,'../writer-boundaries.json'),'utf8')) as InventoryPolicy[];
    return [...writers,...general];
}
