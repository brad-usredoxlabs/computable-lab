import examples from '../../../../config/drafting/series-preview-examples.json'
import { useEffect, useMemo, useState } from 'react'
import type { TaskChatTurn } from '../../types/agentTask'
import type { CllDesign } from '../../types/ai'
import { alphaRowLabels } from '../../types/labware'
import { seriesInputs } from './cllPlate'
import { sourcePlates, type SourcePlate } from './draftSources'
import { seriesVolumes, type Recipe } from './draftComposition'

// Recover only an explicit answer to an editor-issued choice on this layout.
// Earlier deliveries stored the option label, so require a unique match in the
// original options and then use its stable ID against the current library.
export function savedSourceMap(turns: (TaskChatTurn | undefined)[], layout: TaskChatTurn) {
  const options = new Map<string, { id: string; label: string }[]>()
  let selected: string | undefined
  let active = false
  for (const turn of turns) {
    if (!turn || turn.phase !== 'responded' || !turn.delivery?.result.success) continue
    if (turn.messageId === layout.messageId) active = true
    if (active) {
      for (const answer of turn.answers ?? []) {
        const matches = options.get(answer.requestId)?.filter(o => o.label === answer.value)
        if (matches) selected = matches.length === 1 ? matches[0].id : undefined
      }
    }
    for (const q of turn.delivery.result.clarificationRequests ?? [])
      if (q.inspectionChoice === 'sourceMap') options.set(q.id, q.options ?? [])
  }
  return selected
}

export function useDraftMixture(design: CllDesign | undefined, proposedGrid: (label: string) => string, savedMapId?: string) {
  const inputs = useMemo(() => design && seriesInputs(design, proposedGrid), [design, proposedGrid])
  const [loaded, setLoaded] = useState<{ inputs: typeof inputs; plates: SourcePlate[]; error?: string }>()
  const [edits, setEdits] = useState<{
    inputs: typeof inputs
    plateId?: string
    column?: string
    recipe?: Recipe
  }>()
  useEffect(() => {
    if (!inputs?.library) return
    let active = true
    sourcePlates(inputs.library).then(
      (plates) => {
        if (active) setLoaded({ inputs, plates })
      },
      () => {
        if (active) setLoaded({ inputs, plates: [], error: 'Could not read the library plate maps.' })
      },
    )
    return () => {
      active = false
    }
  }, [inputs])
  return useMemo(() => {
    if (!inputs?.library) return
    const result = loaded?.inputs === inputs ? loaded : undefined
    const plates = result?.plates ?? []
    const current = edits?.inputs === inputs ? edits : { inputs, plateId: savedMapId }
    const plate =
      plates.find((p) => p.id === current.plateId) ?? (!current.plateId && plates.length === 1 ? plates[0] : undefined)
    const column = current.column ?? inputs.column
    const recipe = current.recipe ?? inputs.recipe
    const rows = alphaRowLabels(Math.min(32, inputs.lanes))
    let status = ''
    if (!result) status = 'Looking up plate maps…'
    else if (result.error) status = result.error
    else if (!plates.length) status = 'No matching plate map found.'
    else if (column && plates.every((p) => rows.every((row) => p.wells.get(row + column)?.name === ''))) {
      status =
        'Column ' +
        column +
        ' is unused on ' +
        (plates.length === 1 ? 'this plate.' : 'all ' + plates.length + ' plates.')
    } else if (plate && !column) status = 'Choose a source column.'
    else if (plate) {
      const missing = rows.map((row) => row + column).filter((well) => !plate.wells.get(well)?.name)
      if (missing.length) status = 'Missing or unused wells · ' + missing.join(', ')
    }
    return {
      plates,
      plate,
      column,
      recipe,
      rows,
      status,
      inputs,
      update: (patch: Partial<typeof edits>) => setEdits({ ...current, ...patch, inputs }),
    }
  }, [inputs, loaded, edits, savedMapId])
}

type Model = NonNullable<ReturnType<typeof useDraftMixture>>
export type SourcePlateSelection = Pick<Model, 'plates' | 'plate' | 'update'>
export function SourcePlatePicker({ model, label }: { model: SourcePlateSelection; label: string }) {
  const { plate, plates, update } = model
  return (
    <select aria-label={label} value={plate?.id ?? ''} onChange={(e) => update({ plateId: e.target.value })}>
      <option value="">Choose source plate</option>
      {plates.map((p) => (
        <option key={p.id} value={p.id}>
          {p.title.replace(/^(.+) · (Plate [0-9]+)$/, '$2 · $1')}
        </option>
      ))}
    </select>
  )
}

const fields: Record<keyof Recipe, string> = {
  medium: 'Base medium',
  supplement: 'Supplement',
  percent: 'Supplement (% v/v)',
  solvent: 'Stock solvent',
  vehiclePercent: 'Constant solvent % (optional)',
  stockMm: 'Stock (mM)',
  prefill: 'Retained volume (µL)',
  transfer: 'Transfer (µL)',
}
export function DraftMixture({ model }: { model: Model }) {
  const { recipe, update, plate, column, inputs, rows } = model
  const volumes = seriesVolumes(recipe)
  const display = (v: number) => Number(v.toPrecision(8))

  const columns = [...new Set([...(plate?.wells.keys() ?? [])].map((w) => w.replace(/^[A-Z]+/, '')))].sort(
    (a, b) => Number(a) - Number(b),
  )
  return (
    <fieldset className="cll-mixture">
      <legend>Composition preview</legend>
      <p>Local assumptions only. The compiled design below stays unchanged.</p>
      <label>
        Source plate
        <SourcePlatePicker model={model} label="Source plate" />
      </label>
      {plate && (
        <label>
          Source column
          <select value={column} onChange={(e) => update({ column: e.target.value })}>
            <option value="">Select a column</option>
            {columns.map((c) => (
              <option key={c} value={c}>
                {c}
                {rows.every((r) => !plate.wells.get(r + c)?.name) ? ' · unused or missing' : ''}
              </option>
            ))}
          </select>
        </label>
      )}
      {model.status && <p role="status">{model.status}</p>}
      {!plate && model.plates.length > 1 && <p>Choose a source plate to see compound names.</p>}
      {plate && column && (
        <details open>
          <summary>
            {plate.title} · column {column}
          </summary>
          {rows.map((r) => {
            const well = plate.wells.get(r + column)
            return (
              <div key={r}>
                {r}
                {column} · {well ? well.name || 'Unused' : 'Unmapped'}
                {well?.page ? ' · p. ' + well.page : ''}
              </div>
            )
          })}
        </details>
      )}
      <details open>
        <summary>Preview examples</summary>
        {examples.map((example) => (
          <button key={example.label} type="button" onClick={() => update({ recipe: example.recipe })}>
            {example.label}
          </button>
        ))}
      </details>
      <div className="cll-mixture-fields">
        {Object.entries(fields).map(([key, title]) => (
          <label key={key}>
            {title}
            <input
              type={
                ['percent', 'vehiclePercent', 'stockMm', 'prefill', 'transfer'].includes(key)
                  ? 'number'
                  : 'text'
              }
              step="any"
              value={recipe[key as keyof Recipe]}
              onChange={(e) => update({ recipe: { ...recipe, [key]: e.target.value } })}
            />
          </label>
        ))}
      </div>
      {volumes ? (
        <>
          <p>
            First point · {display(volumes.firstMedium)} µL medium + {display(volumes.stock)} µL stock ={' '}
            {display(volumes.mixed)} µL.
          </p>
          <p>
            Later points · {display(volumes.otherMedium)} µL medium
            {volumes.vehicle > 0 && (
              <>
                {' '}
                + {display(volumes.vehicle)} µL {recipe.solvent}
              </>
            )}{' '}
            + {display(volumes.transfer)} µL from the previous point.
          </p>
          <p>
            {display(volumes.mixed / volumes.transfer)}× between points. The tooltip shows{' '}
            {display(volumes.prefill)} µL after onward transfer or final removal.
          </p>
        </>
      ) : (
        <p role="alert">
          Check the medium, supplement, stock and volumes. Use a solvent percentage between 0 and 100 or leave
          it blank.
        </p>
      )}
      <button
        type="button"
        onClick={() => update({ recipe: inputs.recipe, column: inputs.column, plateId: undefined })}
      >
        Reset to design
      </button>
    </fieldset>
  )
}
