import {expect,it} from 'vitest'
import {inspectionWellStatuses} from './inspectionView'
import {projectProtocolReplay} from './protocolReplay'
import {createLabware} from '../../types/labware'
import {computeLabwareStates,getWellState} from '../../graph/lib/eventGraph'
import type {PlateEvent} from '../../types/events'
import {render,screen,cleanup} from '@testing-library/react'
import {WellTooltip} from '../focus/WellTooltip'
it('uses source/target and whole-labware coverage and exposes before/after scientific state',()=>{
 const labware={...createLabware('plate_96','Plate'),labwareId:'plate'},labwares={plate:labware},base:PlateEvent[]=[{eventId:'seed',event_type:'add_material',details:{labwareId:'plate',wells:['A1','H12'],volume:{value:100,unit:'uL'},count:10000}}],event={eventId:'mix',event_type:'mix',details:{labwareId:'plate',duration:'5 min',rpm:400,mode:'orbital_shaking'}};
 const view=projectProtocolReplay({scopeKey:'scope',stepId:'step',boundary:'after',baseline:base,labwares,steps:[{stepId:'step',status:'reviewed',diagnostics:[],graph:{id:'graph',scopeKey:'scope',stepId:'step',sourceId:'EVG',revisionRef:{kind:'record',type:'record-revision',id:'REV-A'},sourceEventIds:['mix'],labwareIds:['plate'],events:[event],labwares:[]}}]});
 const statuses=inspectionWellStatuses(view,labware);expect(statuses.get('A1')).toBe('current');expect(statuses.get('H12')).toBe('current');expect(statuses.size).toBe(96);
 const states=computeLabwareStates(base,new Map(Object.entries(labwares))),well=getWellState(states,'plate','A1');render(<WellTooltip wellId="A1" state={well} beforeState={well} inspectionLabel="Mix" currentEvents={[event as PlateEvent]} clientX={10} clientY={10}/>);expect(screen.getByRole('tooltip').textContent).toContain('Before step');expect(screen.getByRole('tooltip').textContent).toContain('After step');expect(screen.getByRole('tooltip').textContent).toContain('400');cleanup()
})
