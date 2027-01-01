import type {AppContext} from '../server.js'
import {object} from '../revisions/RecordRevisionService.js'

export const schemaId='https://computable-lab.com/schema/computable-lab/event-graph.schema.yaml'
export type Validator=Pick<AppContext['validator'],'validate'|'getSchema'>

export function checkGraph(value:unknown,validator:Validator){
  const validation=validator.validate(value,schemaId)
  if(!validation.valid)return validation.errors.slice(0,12).map(e=>e.path+' '+e.message)
  const graph=object(value)
  const problems:string[]=[]
  const checkIds=(items:unknown[],key:string)=>{
    const ids=new Set<string>()
    for(const [i,item] of items.entries()){
      const id=object(item)[key]
      if(typeof id!=='string'||!id.trim()||ids.has(id))problems.push(key+' missing or duplicated at index '+i)
      else ids.add(id)
    }
    return ids
  }
  const events=graph.events as unknown[]
  if(!String(graph.id).trim())problems.push('Missing graph ID')
  if(!events.length)problems.push('No events emitted')
  checkIds(events,'eventId')
  const labwares=checkIds(graph.labwares as unknown[],'labwareId')
  function visit(node:unknown,path:string,depth:number){
    if(!node||typeof node!=='object'||problems.length>=12)return
    if(depth>40){problems.push('Excessive nesting at '+path);return}
    for(const [key,child] of Object.entries(node)){
      if(/(?:labware_?id$|^(?:source|destination|target)_labware$)/i.test(key)&&(typeof child!=='string'||!labwares.has(child)))
        problems.push('Unknown labware at '+path+'.'+key)
      visit(child,path+'.'+key,depth+1)
    }
  }
  visit(events,'events',0)
  return problems.slice(0,12)
}
