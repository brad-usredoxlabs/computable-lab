"""Archive disposable protocol evidence after browser checks, never weaken API
append-only rules. Requires a dedicated test actor, private records, no foreign
references, an explicit data root and one of the supplied preview services.
"""
import hashlib
import json
import pathlib
import re
import shutil
import subprocess
import sys

args = json.loads(sys.argv[1])
actor, service = args['actor'], args['service']
assert re.fullmatch(r'USR-(?:CC08[ABCD]?|CC09|CC10|CC12|CC13)-[A-Z0-9]+', actor)
assert re.fullmatch(r'computable-(5174|5192|5193)-api\.service', service)
root = pathlib.Path(args['root']).resolve()
if service == 'computable-5192-api.service':
    assert root == pathlib.Path('/home/brad/.local/state/computable-cc-5192/data/worktrees/main')
records, archive = root / 'records', pathlib.Path(args['archive']).resolve() / actor
assert records.is_dir() and not archive.is_relative_to(records)
entries = {}
# Use the application's YAML 1.2 reader. Vendor HTML may contain Unicode line
# separators that the Python YAML 1.1 scanner misreads inside quoted text.
# Parsing every record still precedes ownership/foreign-reference validation.
yaml_module = pathlib.Path(__file__).resolve().parents[3] / 'server/node_modules/yaml/dist/index.js'
inventory = subprocess.check_output(['node', '--input-type=module', '-e', '''
import {readdir,readFile} from 'node:fs/promises';
import {join} from 'node:path';
const {parse}=await import(process.argv[2]);
const rows=[];
async function walk(directory){for(const entry of await readdir(directory,{withFileTypes:true})){
 if(entry.name==='_index')continue;
 const path=join(directory,entry.name);
 if(entry.isSymbolicLink())throw new Error('Refusing a symlink in the record archive inventory: '+path);
 if(entry.isDirectory())await walk(path);
 else if(entry.isFile()&&entry.name.endsWith('.yaml'))rows.push({path,payload:parse(await readFile(path,'utf8'))});
}}
await walk(process.argv[1]);process.stdout.write(JSON.stringify(rows));
''', str(records), yaml_module.as_uri()], text=True)
for row in json.loads(inventory):
    path, payload = pathlib.Path(row['path']), row['payload']
    assert path.resolve().is_relative_to(records) and not path.is_symlink()
    if isinstance(payload, dict):
        identity = payload.get('recordId') or payload.get('id')
        if isinstance(identity, str):
            entries[identity] = (path, payload)
owned = {id for id, (_, p) in entries.items()
         if p.get('createdBy') == actor or p.get('actor') == actor}
owned.add(actor)
runs = set()
for id, (_, p) in entries.items():
    if p.get('kind') == 'access-policy' and p.get('ownerUserId') == actor:
        assert p.get('visibility') == 'private' and not p.get('grants')
        owned.update([id, p['resourceRef']['id']])
assert entries.get(actor, (None, {}))[1].get('username', '').startswith(('cc08-','cc08a-','cc08b-','cc08c-','cc08d-','cc09-','cc10-','cc12-','cc13-'))
# Engine artifacts inherit the owning analysis run. Follow outputs only; never
# follow input references into shared instruments, raw acquisitions or methods.
if actor.startswith(('USR-CC10-','USR-CC12-','USR-CC13-')):
    runs = {id for id in owned if entries.get(id, (None, {}))[1].get('kind') == 'analysis-run'}
    for id, (_, p) in entries.items():
        if p.get('kind') == 'analysis-output-artifact' and p.get('runRef', {}).get('id') in runs:
            owned.add(id)
            reference = p.get('dataReferenceRef', {}).get('id')
            if reference:
                data = entries[reference][1]
                assert any(data.get('path', '').startswith('analysis-artifacts/' + run + '/') for run in runs)
                owned.add(reference)
    for id, (_, p) in entries.items():
        if p.get('kind') == 'view-spec' and p.get('artifactRef', {}).get('id') in owned:
            owned.add(id)
def references(value):
    if isinstance(value, dict):
        if value.get('kind') == 'record' and isinstance(value.get('id'), str):
            yield value['id']
        for item in value.values():
            yield from references(item)
    elif isinstance(value, list):
        for item in value:
            yield from references(item)
for id, (_, p) in entries.items():
    assert id in owned or not owned.intersection(references(p)), ('Foreign reference', id)
proof = []
for id in sorted(owned, key=lambda id: id == actor):
    if id not in entries:
        continue
    path, _ = entries[id]
    destination = archive / 'records' / path.relative_to(records)
    destination.parent.mkdir(parents=True, exist_ok=True)
    assert not destination.exists()
    proof.append({'id': id, 'path': str(path), 'sha256': hashlib.sha256(path.read_bytes()).hexdigest()})
    shutil.move(path, destination)
threads = root / 'var/ai-threads'
for path in sorted(threads.rglob(actor)):
    if path.is_dir():
        destination = archive / 'metadata' / path.relative_to(threads)
        destination.parent.mkdir(parents=True, exist_ok=True)
        shutil.move(path, destination)
# Optional local-provider engine output archive. Inputs under gc-fid are never
# followed or removed. A run-owned generated directory is the only allowed unit.
if runs and args.get('generatedStorageRoot'):
    storage_root = pathlib.Path(args['generatedStorageRoot']).resolve()
    assert storage_root == pathlib.Path('/mnt/vast/computable-lab-data')
    binary_proof = []
    for run in sorted(runs):
        assert re.fullmatch(r'ANR-[a-f0-9]{24}' if actor.startswith('USR-CC10-') else r'ANR-GC(?:A)?-[A-F0-9]+', run)
        output = storage_root / 'analysis-artifacts' / run
        if not output.exists():
            continue
        for file in output.rglob('*'):
            assert not file.is_symlink()
            if file.is_file():
                binary_proof.append({'path': str(file), 'sha256': hashlib.sha256(file.read_bytes()).hexdigest()})
        destination = archive / 'generated-artifacts' / run
        destination.parent.mkdir(parents=True, exist_ok=True)
        assert not destination.exists()
        shutil.move(output, destination)
    (archive / 'generated-artifact-proof.json').write_text(json.dumps(binary_proof, indent=2))
# Working DNA input bytes are unpublished source artifacts, separate from runs.
# Only actor-owned data references in the dedicated hashed intake namespace are
# admitted; never follow sequence source accessions or external reference files.
if actor.startswith('USR-CC10-') and args.get('generatedStorageRoot'):
    storage_root = pathlib.Path(args['generatedStorageRoot']).resolve()
    assert storage_root == pathlib.Path('/mnt/vast/computable-lab-data')
    source_proof = []
    for id in sorted(owned):
        p = entries.get(id, (None, {}))[1]
        if p.get('kind') != 'data-reference' or not str(p.get('path', '')).startswith('sequence-intake/'):
            continue
        relative = p['path']
        assert re.fullmatch(r'sequence-intake/DNA-[a-f0-9]{32}/source\.json', relative)
        source = storage_root / relative
        if not source.exists():
            continue
        assert source.is_file() and not source.is_symlink()
        digest = hashlib.sha256(source.read_bytes()).hexdigest()
        assert digest == p['contentHash']
        destination = archive / 'working-sources' / relative
        destination.parent.mkdir(parents=True, exist_ok=True)
        assert not destination.exists()
        shutil.move(source, destination)
        source_proof.append({'id': id, 'path': relative, 'sha256': digest})
    archive.mkdir(parents=True, exist_ok=True)
    (archive / 'working-source-proof.json').write_text(json.dumps(source_proof, indent=2))
archive.mkdir(parents=True, exist_ok=True)
(archive / 'archive-proof.json').write_text(json.dumps(proof, indent=2))
# A guarded bulk cleanup can archive several actors before one final restart,
# avoiding systemd's repeated-start limit. The caller owns that final restart.
if args.get('restart', True):
    subprocess.run(['systemctl', '--user', 'restart', service], check=True)
print(json.dumps({'actor': actor, 'archived': len(proof)}))
