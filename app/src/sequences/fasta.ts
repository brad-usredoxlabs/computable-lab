export interface FastaSequence {label:string;residues:string;alphabet:string;topology:string;source?:Record<string,unknown>}
export function parseDnaFasta(text:string):FastaSequence[] {
 if(!text.trimStart().startsWith('>'))throw new Error('FASTA must start with a >name header.')
 return text.trimStart().split(/^>/m).filter(s=>s.trim()).map(entry=>{
  const [name,...lines]=entry.split(/\r?\n/);const residues=lines.join('').replace(/\s/g,'')
  if(!name?.trim()||!residues)throw new Error('Every FASTA entry needs a name and sequence.')
  return {label:name.trim(),residues,alphabet:/U/i.test(residues)?'iupac_rna':'iupac_dna',topology:'linear'}
 })
}
