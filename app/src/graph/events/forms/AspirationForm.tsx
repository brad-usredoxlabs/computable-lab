import type {AspirationDetails, EventDetails} from '../../../types/events'
import {WellsSelector, VolumeInput} from '../EventEditor'

export function AspirationForm({details, onChange}: {details: EventDetails; onChange: (details: EventDetails) => void}) {
  const d = details as AspirationDetails
  return <div className="event-form">
    <WellsSelector label="Wells to aspirate" value={d.wells ?? []} onChange={wells => onChange({...d, wells})}/>
    <VolumeInput label="Volume to remove (blank removes all liquid)" value={d.volume} onChange={volume => onChange({...d, volume})}/>
    <label>Assumed doubling time (hours)
      <input type="number" min="0" step="any" value={d.growth_assumption?.doublingTimeHours ?? ''} onChange={event => {
        const {growth_assumption: _previous, ...rest} = d
        const hours = Number(event.target.value)
        onChange(event.target.value && hours > 0 ? {...rest, growth_assumption: {doublingTimeHours: hours, origin: 'assumed'}} : rest)
      }}/>
    </label>
    <p>Optional growth projection from the preceding planned incubations. Leave blank to keep the recorded cell count.</p>
  </div>
}
