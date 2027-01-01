import { readFile, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parse } from 'yaml';

/**
 * Generic domain-profile loader. Domain meaning (e.g. "taxon target set")
 * is declared in data files under schema/knowledge/domain-profiles/ and
 * applied here generically — this module never branches on a profile
 * identity and holds no domain vocabulary (no organism lists, no taxonomy).
 *
 * A profile declares the member constraints a set with that `domainProfile`
 * must satisfy:
 *   member.identity: { required, curiePattern }
 *   member.label:    { required }
 *   member.evidenceRefs: { minItems }
 *   set: { prevalenceMeaningRequired, sourcePinsRequired }
 */
export interface DomainProfile {
  domainProfile: string;
  title?: string;
  description?: string;
  member?: {
    identity?: { required?: boolean; curiePattern?: string };
    label?: { required?: boolean };
    evidenceRefs?: { minItems?: number };
  };
  set?: { prevalenceMeaningRequired?: boolean; sourcePinsRequired?: boolean };
}
export interface DomainProfileViolation { path: string; message: string }

const profilesDir = fileURLToPath(new URL('../../../schema/knowledge/domain-profiles', import.meta.url));

let cache: Promise<Map<string, DomainProfile>> | undefined;
async function loadProfiles(): Promise<Map<string, DomainProfile>> {
  const map = new Map<string, DomainProfile>();
  for (const name of (await readdir(profilesDir)).sort()) {
    if (!name.endsWith('.yaml')) continue;
    const raw = parse(await readFile(join(profilesDir, name), 'utf-8')) as DomainProfile;
    if (typeof raw?.domainProfile !== 'string' || !raw.domainProfile)
      throw new Error(`Domain profile ${name} declares no domainProfile identity.`);
    map.set(raw.domainProfile, raw);
  }
  return map;
}
export async function domainProfiles(): Promise<Map<string, DomainProfile>> {
  return (cache ??= loadProfiles());
}

export interface EvidenceBackedSetLike {
  domainProfile?: string;
  cohort?: string;
  prevalence?: { meaning?: string };
  members?: Array<{
    identity?: { id?: string };
    label?: string;
    evidenceRefs?: Array<{ recordId?: string; revisionId?: string }>;
  }>;
  sourceRevisions?: Array<{ recordId?: string; revisionId?: string }>;
}

/**
 * Apply the DECLARED constraints of the named profile to a set-shaped
 * payload. Generic: the rules come from the data file, never from code
 * branching. Returns violations (empty when the profile is satisfied).
 * An unknown profile identity is itself a violation — profiles are data and
 * must exist to be applied.
 */
export async function validateDomainProfile(set: EvidenceBackedSetLike): Promise<DomainProfileViolation[]> {
  if (!set.domainProfile) return [];
  const profile = (await domainProfiles()).get(set.domainProfile);
  if (!profile)
    return [{ path: '$.domainProfile', message: `Unknown domain profile '${set.domainProfile}'. Author it as data under schema/knowledge/domain-profiles/.` }];
  const violations: DomainProfileViolation[] = [];
  (set.members ?? []).forEach((member, index) => {
    const identity = profile.member?.identity;
    if (identity?.required && !member.identity?.id)
      violations.push({ path: `$.members[${index}].identity.id`, message: `Domain profile '${profile.domainProfile}' requires a member identity.` });
    if (identity?.curiePattern && member.identity?.id && !new RegExp(identity.curiePattern).test(member.identity.id))
      violations.push({ path: `$.members[${index}].identity.id`, message: `Member identity '${member.identity.id}' does not match the CURIE shape declared by domain profile '${profile.domainProfile}'.` });
    if (profile.member?.label?.required && !member.label)
      violations.push({ path: `$.members[${index}].label`, message: `Domain profile '${profile.domainProfile}' requires a member label.` });
    const minItems = profile.member?.evidenceRefs?.minItems ?? 0;
    if ((member.evidenceRefs?.length ?? 0) < minItems)
      violations.push({ path: `$.members[${index}].evidenceRefs`, message: `Domain profile '${profile.domainProfile}' requires at least ${minItems} evidence reference(s) per member.` });
  });
  if (profile.set?.prevalenceMeaningRequired && !set.prevalence?.meaning)
    violations.push({ path: '$.prevalence.meaning', message: `Domain profile '${profile.domainProfile}' requires a prevalence meaning.` });
  if (profile.set?.sourcePinsRequired && !(set.sourceRevisions?.length))
    violations.push({ path: '$.sourceRevisions', message: `Domain profile '${profile.domainProfile}' requires at least one source revision pin.` });
  return violations;
}