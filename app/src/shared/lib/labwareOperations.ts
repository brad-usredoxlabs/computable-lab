import {parse} from 'yaml'
import raw from '../../../../config/drafting/labware-operations.yaml?raw'
import type {PlateEvent} from '../../types/events'
interface Operation {label:string;icon:string;wholeLabwareWhenWellsOmitted:boolean;modes?:Record<string,Partial<Operation>>}
interface DisplayField {key:string;format:string}
const policy=parse(raw) as {operations:Record<string,Operation>;fields:DisplayField[];unitLabels:Record<string,string>}
export function labwareOperation(event:PlateEvent):Operation|undefined {
 const operation=policy.operations[event.event_type]
 if(!operation)return undefined
 const mode=(event.details as Record<string,unknown>).mode
 return {...operation,...(typeof mode==='string'?operation.modes?.[mode]:{})}
}
export function coversWholeLabware(event:PlateEvent):boolean {
 return !('wells' in event.details&&Array.isArray(event.details.wells))&&Boolean(labwareOperation(event)?.wholeLabwareWhenWellsOmitted)
}
export function operationDetailValue(key:string,value:unknown):string|null {
 const field=policy.fields.find(field=>field.key===key)
 if(!field||value===undefined||value===null)return null
 if(typeof value==='object'){
  const quantity=value as {value?:unknown;unit?:unknown}
  if(typeof quantity.value==='number'&&typeof quantity.unit==='string')return `${quantity.value} ${policy.unitLabels[quantity.unit]??quantity.unit}`
  return null
 }
 if(typeof value!=='string'&&typeof value!=='number')return null
 return field.format.replace('{value}',String(value))
}
export function operationDetails(event:PlateEvent):string {
 const raw=event.details as Record<string,unknown>
 const growth=raw.growth_assumption as {doublingTimeHours?:number}|undefined
 const details:Record<string,unknown>={...raw,...(growth?{assumedDoublingTimeHours:growth.doublingTimeHours}:{})}
 return policy.fields.map(field=>operationDetailValue(field.key,details[field.key])).filter(Boolean).join(' · ')
}
