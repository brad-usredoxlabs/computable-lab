import {parseBlastEvidence} from './blastEvidence.js';
import { execFile, spawn } from 'node:child_process';
import { promisify } from 'node:util';
import { createHash } from 'node:crypto';
import { readFile, writeFile, access, open } from 'node:fs/promises';
import { join, isAbsolute } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parse } from 'yaml';
import type { AppContext } from '../server.js';
import type { OutputManifest } from '../analysis/analysisRunner.js';
import { RecordRevisionService } from '../revisions/RecordRevisionService.js';
import { virtualPcr, parseFasta, normalizeSequence, reverseComplement, type AlphabetSpec, type PcrParameters, type Template } from './sequenceEngine.js';
import {parsePlacementMap,scorePlacement,comparePlacementOrientations,validateBackbone,type AlignmentRow,type Orientation,type PlacementPolicy} from './oligoPlacement.js';
import {readSequenceArtifact} from './sequenceArtifacts.js';
const exec = promisify(execFile);
export const SEQUENCE_SCHEMA = 'https://computable-lab.com/schema/bio/';
export async function sequenceConfig(name: string): Promise<Record<string, any>> {
  return parse(await readFile(fileURLToPath(new URL(`../../../config/sequence-analysis/${name}.yaml`, import.meta.url)), 'utf8')) as Record<string, any>;
}
export interface Endpoint {
  engine: string; runtime: 'builtin'|'local'|'container'; version: string; executable?: string;
  executableSha256?: string; databaseBuilder?: string; databaseBuilderSha256?: string;
  engineSha256?: string;
  image?: string; timeoutSeconds: number; threads: number;
}
export async function builtinEngineHash(): Promise<string> {
  let bytes: Buffer;
  try { bytes=await readFile(new URL('./sequenceEngine.js',import.meta.url)); } catch { bytes=await readFile(new URL('./sequenceEngine.ts',import.meta.url)); }
  const alphabets=await readFile(new URL('../../../config/sequence-analysis/alphabets.yaml',import.meta.url));
  return createHash('sha256').update(bytes).update(alphabets).digest('hex');
}
export async function binaryHash(path: string): Promise<string> {
  if (!isAbsolute(path)) throw new Error('Executable paths must be absolute.');
  return createHash('sha256').update(await readFile(path)).digest('hex');
}
async function command(endpoint: Endpoint, args: string[], dir?: string, builder = false, version = false): Promise<string> {
  const executable = builder ? endpoint.databaseBuilder : endpoint.executable;
  if (endpoint.runtime === 'container') {
    if (!endpoint.image?.match(/@sha256:[a-f0-9]{64}$/)) throw new Error('Container image must be pinned by digest.');
    const flags = ['run','--pull','never','--rm','--network','none','--read-only','--cap-drop','ALL','--security-opt','no-new-privileges','--tmpfs','/tmp:rw,nosuid,nodev'];
    if (dir) flags.push('--mount', `type=bind,src=${dir},dst=${dir}`, '--workdir', dir);
    const tool = builder ? 'makeblastdb' : endpoint.engine;
    const result = await exec('docker', [...flags, '--entrypoint', tool, endpoint.image, ...args], { timeout: endpoint.timeoutSeconds*1000, maxBuffer: 64*1024*1024 });
    return version ? result.stdout || result.stderr : result.stdout;
  }
  if (!executable) throw new Error('Local executable is not configured.');
  const expected = builder ? endpoint.databaseBuilderSha256 : endpoint.executableSha256;
  if (await binaryHash(executable) !== expected) throw new Error('Executable checksum changed. Review and configure a new endpoint revision.');
  // MAFFT reopens /dev/stderr internally; Node's default socket cannot be reopened.
  // A regular diagnostic file also keeps progress messages out of FASTA output.
  if(endpoint.engine==='mafft' && dir) {
    const diagnostics=join(dir,'mafft-stderr.log');const fd=await open(diagnostics,'w');
    try {
      return await new Promise<string>((resolve,reject)=>{
        const child=spawn(executable,args,{cwd:dir,stdio:['ignore','pipe',fd.fd],timeout:endpoint.timeoutSeconds*1000});
        const chunks:Buffer[]=[];let bytes=0;let overflow=false;
        child.stdout!.on('data',(chunk:Buffer)=>{bytes+=chunk.length;if(bytes>64*1024*1024){overflow=true;child.kill();}else chunks.push(chunk);});
        child.on('error',reject);
        child.on('close',async code=>{if(code===0&&!overflow)resolve(Buffer.concat(chunks).toString('utf8'));else reject(new Error(overflow?'Alignment output exceeds 64 MB.':`MAFFT failed (${code}): ${(await readFile(diagnostics,'utf8')).slice(-4000)}`));});
      });
    } finally {await fd.close();}
  }
  const result = await exec(executable, args, { timeout: endpoint.timeoutSeconds*1000, maxBuffer: 64*1024*1024, ...(dir ? { cwd: dir } : {}), ...(endpoint.engine==='blastn'?{env:{...process.env,NCBI_DONT_USE_LOCAL_CONFIG:'1',BLAST_USAGE_REPORT:'false'}}:{}) });
  return version ? result.stdout || result.stderr : result.stdout;
}
export async function inspectEndpoint(endpoint: Endpoint): Promise<{ ready: boolean; versionOutput: string }> {
  const config = await sequenceConfig('capabilities');
  const engine = config.engines.find((x: {id: string}) => x.id === endpoint.engine);
  if (!engine) throw new Error('Unknown sequence engine.');
  if (!engine.runtime.includes(endpoint.runtime)) throw new Error('Unsupported runtime for this engine.');
  if (endpoint.runtime === 'builtin') {
    if(endpoint.engineSha256 && endpoint.engineSha256 !== await builtinEngineHash()) throw new Error('The built-in engine changed. Configure a new endpoint before running it.');
    if (endpoint.version !== engine.version) throw new Error(`Installed engine version is ${engine.version}.`);
    return { ready: true, versionOutput: engine.version };
  }
  if(endpoint.engine==='primer3'){const {thermodynamicHash}=await import('./PrimerDesignWorkspace.js');const e=endpoint as Endpoint&{thermodynamicParametersPath:string;thermodynamicParametersSha256:string};if(await thermodynamicHash(e.thermodynamicParametersPath)!==e.thermodynamicParametersSha256)throw new Error('Thermodynamic parameter checksum changed. Configure a new reviewed endpoint.');}
  const versionOutput = await command(endpoint, engine.versionArgs, undefined, false, true);
  if (!versionOutput.includes(endpoint.version)) throw new Error(`Configured version ${endpoint.version} does not match executable: ${versionOutput.slice(0,300)}`);
  if (endpoint.engine === 'blastn') { const builderVersion=await command(endpoint, ['-version'], undefined, true, true); if(!builderVersion.includes(endpoint.version))throw new Error('makeblastdb must match the configured BLAST version.'); }
  return { ready: true, versionOutput: versionOutput.trim() };
}
/** Resolve only immutable revisions; collection and oligo members are pinned at authoring. */
export async function resolveSequences(ctx: AppContext, ref: {id: string}, seen = new Set<string>()): Promise<Template[]> {
  if (seen.has(ref.id)) throw new Error('Cyclic sequence collection.');
  const next = new Set(seen); next.add(ref.id);
  const revision = await new RecordRevisionService(ctx.store).read(ref);
  const p = revision.payload.snapshot;
  if (p.kind === 'sequence') return [{ id: revision.payload.sourceRecordId, revisionId:revision.recordId, alphabet:String(p.alphabet), residues: String(p.residues), topology: String(p.topology ?? 'linear') }];
  if (p.kind === 'oligo-spec') return resolveSequences(ctx, p.sequenceRef as {id:string}, next);
  if (p.kind === 'sequence-collection') {
    const members = await Promise.all((p.members as Array<{id:string}>).map(r => resolveSequences(ctx,r,next)));
    return members.flat();
  }
  throw new Error(`Expected a sequence, oligo or collection revision; got ${String(p.kind)}.`);
}
export async function oligoPlacementAdapterHash():Promise<string> {
 const hash=createHash('sha256');
 for(const name of ['sequenceRuntime','oligoPlacement','sequenceArtifacts']) {
  try{hash.update(await readFile(new URL(`./${name}.js`,import.meta.url)));}catch{hash.update(await readFile(new URL(`./${name}.ts`,import.meta.url)));}
 }
 hash.update(await readFile(new URL('../../../config/sequence-analysis/alphabets.yaml',import.meta.url)));
 hash.update(await readFile(new URL('../../../config/sequence-analysis/oligo-placement.yaml',import.meta.url)));
 return hash.digest('hex');
}
async function executeOligoFragments(ctx:AppContext,endpoint:Endpoint,inputs:Record<string,{id:string}>,parameters:Record<string,unknown>,dir:string) {
 const config=await sequenceConfig('oligo-placement');const revisions=new RecordRevisionService(ctx.store);
 const source=(await revisions.read(inputs.alignment!)).payload.snapshot as Record<string,any>;
 const sourceMethod=(await revisions.read(source.frozenRevisionRef)).payload.snapshot as Record<string,any>;
 if(source.kind!=='analysis-run'||source.status!=='succeeded'||sourceMethod.sequenceMethod?.operation!==config.sourceOperation)throw new Error('The frozen input is not a successful reference alignment.');
 const artifact=source.outputManifest?.artifacts?.find((a:Record<string,unknown>)=>a.dataKind==='alignment');
 if(!artifact)throw new Error('The frozen source has no alignment artifact.');
 const backbone=await readSequenceArtifact(ctx,artifact,inputs.alignmentData?async id=>{
  const data=await revisions.read(inputs.alignmentData!);if(data.payload.sourceRecordId!==id)throw new Error('Frozen alignment data does not match its source artifact.');
  return {recordId:id,schemaId:data.payload.sourceSchemaId,payload:data.payload.snapshot};
 }:undefined) as AlignmentRow[];validateBackbone(backbone);
 const selection=parameters.selection as Array<{input:string;recordId:string;label:string;role:string}>;
 const policy=parameters.policy as PlacementPolicy;
 const validation=ctx.validator.validate(parameters,SEQUENCE_SCHEMA+'oligo-placement-parameters.schema.yaml');
 if(!validation.valid)throw new Error('Invalid frozen comparison parameters.');
 const width=backbone[0]!.aligned.length;
 if(selection.length>config.maxOligos||width>config.maxAlignmentColumns||width*backbone.length*selection.length*2>config.maxComparisonCells)throw new Error('The frozen comparison exceeds configured workload limits.');
 const alphabet=(await sequenceConfig('alphabets'))[policy.alphabet] as AlphabetSpec;
 const queries=[];const expected=new Map<string,string>();
 for(const [i,row] of selection.entries()) {
  const resolved=await resolveSequences(ctx,inputs[row.input]!);if(resolved.length!==1)throw new Error('Each oligo input must resolve to one frozen sequence.');
  const residues=normalizeSequence(resolved[0]!.residues,alphabet);if(residues.length>config.maxOligoResidues)throw new Error('Oligo exceeds the configured comparison limit.');
  const orientations=[{orientation:'as-supplied' as Orientation,key:`o${i}_plus`,residues},{orientation:'reverse-complement' as Orientation,key:`o${i}_minus`,residues:reverseComplement(residues,alphabet)}];
  orientations.forEach(q=>expected.set(q.key,q.residues));queries.push({row,residues,orientations,revisionId:inputs[row.input]!.id});
 }
 const referenceFile=join(dir,'fixed-references.fasta');const fragmentFile=join(dir,'oligos.fasta');
 await writeFile(referenceFile,backbone.map((r,i)=>`>r${i}\n${r.aligned}\n`).join(''));
 await writeFile(fragmentFile,[...expected].map(([key,residues])=>`>${key}\n${residues}\n`).join(''));
 const output=parseFasta(await command(endpoint,[...config.mafftArguments,'--thread',String(endpoint.threads),'--threadit','0','--addfragments',fragmentFile,referenceFile],dir));
 const outputById=new Map(output.map(row=>[row.label.split(/\s/)[0]!,row.residues]));
 if(outputById.size!==output.length||output.length!==backbone.length+expected.size)throw new Error('MAFFT returned missing, extra or repeated alignment rows.');
 backbone.forEach((row,i)=>{if(outputById.get(`r${i}`)?.toUpperCase()!==row.aligned.toUpperCase())throw new Error('MAFFT changed the fixed reference alignment.');});
 const maps=parsePlacementMap(await readFile(`${fragmentFile}.map`,'utf8'),expected);
 const oligos=queries.map(query=>{
  const orientations=query.orientations.map(q=>{
   const aligned=outputById.get(q.key);const map=maps.get(q.key)!;
   if(!aligned||aligned.length!==width)throw new Error('MAFFT changed the fixed alignment width.');
   const mappedColumns=new Set(map.filter((c):c is number=>c!==null));
   map.forEach((column,index)=>{if(column!==null&&aligned[column-1]?.toUpperCase()!==q.residues[index])throw new Error('Fragment alignment disagrees with its base map.');});
   for(let col=0;col<width;col++)if(aligned[col]!=='-'&&!mappedColumns.has(col+1))throw new Error('Fragment alignment contains an unaccounted base.');
   const perReference=backbone.map(reference=>scorePlacement(reference,q.residues,map,q.orientation,alphabet,policy));
   return {orientation:q.orientation,residues:q.residues,aligned,coordinateMap:map.map((column,index)=>({oligoPosition:q.orientation==='as-supplied'?index+1:map.length-index,alignmentColumn:column})),perReference,score:perReference.reduce((n,r)=>n+r.score,0),mappedBases:mappedColumns.size,unmappedBases:map.filter(c=>c===null).length};
  });
  return {recordId:query.row.recordId,revisionId:query.revisionId,label:query.row.label,role:query.row.role,residues:query.residues,orientations,preferredOrientation:comparePlacementOrientations(orientations[0]!,orientations[1]!),perReference:backbone.map((ref,i)=>({referenceId:ref.sequenceId,preferredOrientation:comparePlacementOrientations(orientations[0]!.perReference[i]!,orientations[1]!.perReference[i]!)}))};
 });
 return {sourceAlignmentId:parameters.sourceAlignmentId,policy,backbone,oligos};
}
export async function executeSequenceMethod(ctx: AppContext, method: Record<string, any>, inputs: Record<string, {id:string}>, parameters: Record<string, unknown>, dir: string, actor?:string): Promise<OutputManifest> {
  const revisions = new RecordRevisionService(ctx.store);
  const endpoint = (await revisions.read(method.endpointRevisionRef)).payload.snapshot as unknown as Endpoint;
  await inspectEndpoint(endpoint);
  const op = String(method.operation);
  const capabilities=await sequenceConfig('capabilities');
  if (endpoint.engine !== (capabilities.methods?.[op]?.engine??op)) throw new Error('Method engine differs from its pinned endpoint.');
  const limits=(await sequenceConfig('capabilities')).limits;
  const checkSize=(sequences:Template[])=>{if(sequences.length>limits.maxSequenceCount || sequences.reduce((n,s)=>n+s.residues.length,0)>limits.maxReferenceResidues)throw new Error('Reference collection exceeds this endpoint workload limit. Review the workload limits in the sequence analysis configuration.');};
  const manifest: OutputManifest = { version:1, artifacts:[], views:[], metrics:[], logs:[] };
  const publish = (name: string, dataKind: string, value: unknown, renderer = 'table') => {
    manifest.artifacts.push({ name, dataKind, value }); manifest.views.push({name,renderer,artifact:name});
  };
  if(op==='specificity-blastn'||op==='specificity-pcr'){const {executeSpecificityMethod}=await import('./SpecificityWorkspace.js');return executeSpecificityMethod(ctx,method,inputs,parameters,dir,actor);
  } else if(op==='primer-design'){const {executePrimerMethod}=await import('./PrimerDesignWorkspace.js');publish('primer-design','sequence-hits',await executePrimerMethod(ctx,method,inputs,parameters,dir,endpoint,args=>command(endpoint,args,dir),actor));
  } else if (op === 'oligo-placement') {
    if(method.adapterSha256!==await oligoPlacementAdapterHash())throw new Error('The comparison adapter changed. Review a new comparison before running.');
    publish('oligo-comparison','sequence-hits',await executeOligoFragments(ctx,endpoint,inputs,parameters,dir));
  } else if (op === 'virtual-pcr') {
    const alphabets = await sequenceConfig('alphabets');
    const [references, forward, reverse, probe] = await Promise.all([
      resolveSequences(ctx,inputs.references!),resolveSequences(ctx,inputs.forward!),resolveSequences(ctx,inputs.reverse!),
      inputs.probe ? resolveSequences(ctx,inputs.probe) : Promise.resolve([]),
    ]);
    checkSize(references);
    if([...references,...forward,...reverse,...probe].some(q=>alphabets[q.alphabet!]?.family!=='dna'))throw new Error('Virtual PCR requires DNA sequences.');
    if([...forward,...reverse,...probe].some(x=>x.residues.length>limits.maxOligoResidues))throw new Error('Oligo exceeds the configured size limit.');
    if (forward.length !== 1 || reverse.length !== 1 || probe.length > 1) throw new Error('Select one sequence for each primer and probe.');
    const products = virtualPcr(references,forward[0]!.residues,reverse[0]!.residues,probe[0]?.residues,parameters as unknown as PcrParameters,alphabets.iupac_dna as AlphabetSpec);
    publish('amplicons','sequence-hits',products);
    manifest.logs.push({level:'info',message:'Computational prediction. Ambiguous reference bases match only when all possibilities are covered by the oligo; probe sites are exact and internal to the primers.'});
  } else {
    const queries = await resolveSequences(ctx,inputs.queries!);
    checkSize(queries);
    const alphabets=await sequenceConfig('alphabets');
    const families=new Set(queries.map(q=>alphabets[q.alphabet!]?.family));
    if(families.size!==1 || families.has(undefined))throw new Error('Select sequences from one declared alphabet family.');
    if(op==='blastn' && !families.has('dna'))throw new Error('Nucleotide BLAST requires DNA sequences; explicitly convert RNA before this analysis.');
    const labels = queries.map((q,i) => ({ key:`q${i}`, ...q }));
    const queryFile = join(dir,'queries.fasta');
    await writeFile(queryFile,labels.map(q => `>${q.key}\n${q.residues}\n`).join(''));
    if (op === 'mafft') {
      const strategy = String(parameters.strategy);
      const args = [families.has('protein')?'--amino':'--nuc','--thread',String(endpoint.threads),'--threadit','0'];
      args.push(`--${strategy}`);
      if (strategy !== 'auto') args.push('--maxiterate',String(parameters.maxIterations));
      args.push(queryFile);
      const alignment = parseFasta(await command(endpoint,args,dir)).map(row => {
        const original = labels.find(q => q.key === row.label.split(/\s/)[0]);
        if (!original) throw new Error('Alignment returned an unknown sequence identifier.');
        let coordinate = 0;
        const coordinateMap = [...row.residues].map(x => x === '-' ? null : ++coordinate);
        if (row.residues.replace(/-/g,'').toUpperCase() !== original.residues) throw new Error('Alignment changed sequence residues.');
        return { sequenceId:original.id, revisionId:original.revisionId, aligned:row.residues, coordinateMap };
      });
      if (alignment.length !== queries.length || new Set(alignment.map(x=>x.aligned.length)).size !== 1) throw new Error('Incomplete or inconsistent alignment output.');
      publish('alignment','alignment',alignment);
    } else if (op === 'blastn') {
      const references = await resolveSequences(ctx,inputs.references!);
      checkSize(references);
      if(references.some(q=>alphabets[q.alphabet!]?.family!=='dna'))throw new Error('BLAST reference sequences must use a DNA alphabet.');
      const dbFile = join(dir,'references.fasta'); const db = join(dir,'reference-db');
      await writeFile(dbFile,references.map((q,i)=>`>r${i}\n${q.residues}\n`).join(''));
      const builderArgs=['-in',dbFile,'-dbtype','nucl','-parse_seqids','-out',db];
      const builderOutput=await command(endpoint,builderArgs,dir,true);
      const args=['-query',queryFile,'-db',db,'-task',String(parameters.task),'-evalue',String(parameters.evalue),'-max_target_seqs',String(parameters.maxHits),'-num_threads',String(endpoint.threads),...(parameters.dust!==undefined?['-dust',parameters.dust?'yes':'no']:[]),'-outfmt','7 qseqid sseqid qlen slen pident length nident mismatch gaps qstart qend sstart send evalue bitscore qcovhsp qseq sseq sstrand'];
      const output=await command(endpoint,args,dir);
      const evidence=parseBlastEvidence(output,queries,references,parameters,alphabets.iupac_dna as AlphabetSpec);
      publish('hits','sequence-hits',evidence.hits);
      publish('blast-evidence','sequence-hits',{...evidence,args,builderArgs,builderOutput,environment:{NCBI_DONT_USE_LOCAL_CONFIG:'1',BLAST_USAGE_REPORT:'false'}});

    } else throw new Error('Unknown analysis operation.');
  }
  manifest.logs.push({level:'info',message:`Engine ${endpoint.engine} ${endpoint.version}; runtime ${endpoint.runtime}; inputs and endpoint pinned to record revisions.`});
  return manifest;
}

/** Discovery reads the declared engine menu and returns concrete, checksum-pinned configurations. */
export async function discoverEndpoints(): Promise<Array<Record<string,unknown>>> {
  const config=await sequenceConfig('capabilities');const found:Array<Record<string,unknown>>=[];
  for(const engine of config.engines) {
    if(engine.runtime.includes('builtin')) {found.push({engine:engine.id,runtime:'builtin',version:engine.version,engineSha256:await builtinEngineHash()});continue;}
    for(const directory of (process.env.PATH??'').split(':').filter(Boolean)) {
      const path=join(directory,engine.id);
      try {
        await access(path,1);const hash=await binaryHash(path);
        const result=await exec(path,engine.versionArgs,{timeout:10000,maxBuffer:100000});
        const versionOutput=(result.stdout||result.stderr).trim();
        const configuration:Record<string,unknown>={engine:engine.id,runtime:'local',executable:path,executableSha256:hash,versionOutput};
        if(engine.id==='blastn') {const builder=join(directory,'makeblastdb');configuration.databaseBuilder=builder;configuration.databaseBuilderSha256=await binaryHash(builder);}
        found.push(configuration);break;
      } catch { /* Not an installed usable executable in this PATH entry. */ }
    }
  }
  return found;
}
export async function deployEndpoint(endpoint:Endpoint):Promise<void> {
  if(endpoint.runtime!=='container'||!endpoint.image?.match(/@sha256:[a-f0-9]{64}$/))throw new Error('Deployment requires a container image pinned by digest.');
  await exec('docker',['pull',endpoint.image],{timeout:endpoint.timeoutSeconds*1000,maxBuffer:10*1024*1024});
}
