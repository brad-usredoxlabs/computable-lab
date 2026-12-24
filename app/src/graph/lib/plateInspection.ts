import type { PlateInspection } from '../../../../server/src/agent-runtime/plateInspection'
import type { WellComputedState } from './eventGraph'
import type { Labware } from '../../types/labware'

// Serialize the editor ledger without reinterpreting carrier volumes or unknown concentrations.
export function inspectionPlates(
  labwares: Iterable<Labware>,
  states: (id: string) => ReadonlyMap<string, WellComputedState> | undefined,
): PlateInspection['plates'] {
  const plates: PlateInspection['plates'] = []
  for (const { labwareId: id, name, addressing } of labwares) {
    if (addressing.type !== 'grid') continue
    const { rows, columns } = addressing
    if (!rows || !columns) continue
    const wells = Array.from(states(id) ?? [], ([well, state]) => ({
      well,
      volume_uL: state.volume_uL,
      materials: state.materials.map((m) => ({
        name: m.materialRef,
        role: m.role,
        count: m.count,
        volume_uL: m.volumeIsCarrier ? undefined : m.volume_uL,
        concentration: m.concentrationUnknown || !m.concentration
          ? null
          : { value: m.concentration.value, unit: m.concentration.unit },
      })),
    }))
    plates.push({ id, name: name || id, rows, columns, wells })
  }
  return plates
}
