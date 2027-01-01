// One source of paths for built JS, TypeScript, CLL and release tooling.
import { existsSync, lstatSync, readdirSync, readFileSync } from 'node:fs';
import { resolve, join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parse } from 'yaml';

const root = fileURLToPath(new URL('../', import.meta.url));
export const legacyDir = join(root, 'config/agent/components');
export const packageDir = join(root, 'components');
const names = (dir) => (existsSync(dir) ? readdirSync(dir).sort() : []);
function regular(path) {
  if (!lstatSync(path).isFile()) throw Error('Expected a regular declaration file: ' + path);
  return path;
}
export function packageIds(directory = packageDir) {
  return names(directory).filter((id) => {
    if (id.startsWith('.') || id === 'README.md') return false;
    if (!/^[a-z][a-z0-9-]*$/.test(id) || !lstatSync(join(directory, id)).isDirectory())
      throw Error('Invalid component directory: ' + id);
    const files = names(join(directory, id));
    if (!files.includes('component.yaml') && !files.includes('native.yaml'))
      throw Error('Missing declaration: ' + id);
    for (const file of ['component.yaml', 'native.yaml', 'handler.yaml'])
      if (files.includes(file)) regular(join(directory, id, file));
    return true;
  });
}
export function nativeFiles(
  directory = legacyDir,
  packages = resolve(directory) === legacyDir ? packageDir : undefined,
) {
  const paths = new Map();
  function add(id, path) {
    if (paths.has(id)) throw Error('Duplicate component identity: ' + id);
    paths.set(id, regular(path));
  }
  for (const name of names(directory))
    if (name.endsWith('.yaml')) add(name.slice(0, -5), join(directory, name));
  if (packages)
    for (const id of packageIds(packages)) {
      const path = join(packages, id, 'native.yaml');
      if (existsSync(path)) add(id, path);
    }
  return new Map([...paths].sort(([a], [b]) => a.localeCompare(b)));
}
export function nativePath(id) {
  if (!/^[a-z][a-z0-9-]*$/.test(id)) return;
  const flat = join(legacyDir, id + '.yaml'),
    dir = join(packageDir, id),
    packaged = join(dir, 'native.yaml');
  if (existsSync(dir) && !lstatSync(dir).isDirectory()) throw Error('Invalid component directory: ' + id);
  if (existsSync(packaged)) {
    if (existsSync(flat)) throw Error('Duplicate component identity: ' + id);
    return regular(packaged);
  }
  if (existsSync(flat)) return regular(flat);
}
export function nativeRelativePath(id) {
  const path = nativePath(id);
  if (!path) throw Error('Unknown component: ' + id);
  return relative(root, path).split(sep).join('/');
}
export function nativeDeclarations() {
  return Object.fromEntries(
    [...nativeFiles()].map(([id, path]) => {
      const declaration = parse(readFileSync(path, 'utf8'));
      if (declaration.id !== id) throw Error('A component declaration does not match its file name: ' + id);
      const { id: _, ...spec } = declaration;
      return [id, spec];
    }),
  );
}
