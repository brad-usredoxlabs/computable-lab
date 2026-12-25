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
