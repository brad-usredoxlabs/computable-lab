import { getLabwareDefinitionRegistry, type LabwareDefinitionRecord } from './LabwareDefinitionRegistry.js'

// Registry metadata and the writable definition schema differ. Preserve the
// scientific fields, including legacy aliases, geometry and render hints.
export function localDefinition(template: LabwareDefinitionRecord) {
  const { specificity, source, offerable, ...definition } = template
  if (offerable === false || template.vendor || template.read_only) return
  return {
    ...definition,
    source: typeof source === 'object' ? source : { kind: 'curated' },
    unanchored_reason: 'Generic registry template ' + template.id + ' has no ontology anchor.',
  }
}

export function registryDefinition(id: string) {
  const template = getLabwareDefinitionRegistry().get(id)
  return template && localDefinition(template)
}

// Defaults are available to planning even in a new, empty repository. No
// physical instance, purchase, or user-owned definition is written on startup.
export function planningDefinitions() {
  return getLabwareDefinitionRegistry().list().flatMap(template => {
    const payload = localDefinition(template)
    return payload ? [{
      recordId: payload.recordId,
      schemaId: 'https://computable-lab.com/schema/computable-lab/labware-definition.schema.yaml',
      payload,
      meta: { kind: payload.kind, commitSha: 'seed' },
    }] : []
  })
}
