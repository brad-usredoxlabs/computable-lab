import {act,renderHook} from '@testing-library/react'
import {expect,it} from 'vitest'
import {ProtocolSelectionProvider,useProtocolSelection} from './ProtocolSelectionContext'
import {protocolChatContext} from './protocolChatContext'

it('projects the selected saved source, quantities and step scope without an editable head SHA',()=>{
 const {result}=renderHook(useProtocolSelection,{wrapper:ProtocolSelectionProvider})
 const sourceContext={recordId:'PRT-family',revisionRef:{id:'REV-family'},text:'Prepare 10 mL: 9.98 mL carrier and 10 µL of each stock.'}
 act(()=>{result.current!.setProtocol({recordId:'PRT-procedure',revisionRef:{id:'REV-procedure'},sourceContext});result.current!.setSteps([{stepId:'prepare',label:'Prepare stain',ordinal:1,kind:'add_material'}]);result.current!.setStepsPending(false)})
 expect(protocolChatContext(result.current)).toMatchObject({recordId:'PRT-procedure',revisionRef:{id:'REV-procedure'},readOnly:true,sourceContext,steps:[{stepId:'prepare'}]})
 expect(protocolChatContext(result.current)).not.toHaveProperty('sha')
 act(()=>result.current!.setStepsPending(true))
 expect(protocolChatContext(result.current)).toBeNull()
 act(()=>{result.current!.setProtocol({recordId:'PRT-other'});result.current!.setStepsPending(false)})
 expect(protocolChatContext(result.current)).not.toHaveProperty('sourceContext')
 expect(protocolChatContext(null)).toBeNull()
})
