export interface GcLabelComponent {
  compoundId: string;
  name: string;
  structuralNomenclature?: string | undefined;
  chain?: string | undefined;
}

export function mappingLabel(component: GcLabelComponent, format: unknown): string {
  if (format === undefined || format === 'library-name') return component.name;
  if (format !== 'structure-name' && format !== 'structure-name-without-methyl') {
    throw new Error('Choose a declared GC mapping label format.');
  }

  const structure = component.structuralNomenclature?.trim() || component.chain?.trim();
  if (!structure) {
    throw new Error(`Component ${component.compoundId} has no declared structural nomenclature for the requested label format.`);
  }
  // Some reference libraries already decorate names with this exact structure.
  const suffix = ` — ${structure}`;
  let name = component.name.trim();
  if (name.endsWith(suffix)) name = name.slice(0, -suffix.length).trimEnd();
  if (format === 'structure-name-without-methyl') name = name.replace(/^methyl\s+/i, '');
  if (!name) throw new Error(`Component ${component.compoundId} has no compound name for the requested label format.`);
  return `${structure} ${name}`;
}

/** Preserve a scientist's own caption while presenting library names consistently. */
export function gcDisplayLabel(label: string, component?: GcLabelComponent): string {
  if (!component || label !== component.name ||
      !(component.structuralNomenclature?.trim() || component.chain?.trim())) return label;
  return mappingLabel(component, 'structure-name-without-methyl');
}
