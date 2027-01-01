import {cleanup,fireEvent,render,screen,waitFor} from '@testing-library/react'
import {afterEach,expect,it,vi} from 'vitest'
import {SequenceEditor} from './SequenceEditor'
const api=vi.hoisted(()=>({draftApi:vi.fn(),sequenceApi:vi.fn()}))
vi.mock('./api',()=>api)
afterEach(()=>{cleanup();vi.clearAllMocks()})
it('saves supplied oligo chemistry with one scientist gesture through the native task owner',async()=>{
 const fields={sequence:{label:'Supplied probe',residues:'ACGTAC',alphabet:'iupac_dna',topology:'linear'},modifications:[{position:'5-prime',label:'FAM',role:'reporter'}],vendor:'Supplied vendor'}
 const native={snapshot:{key:'child:1',fields,review:null},compile:vi.fn(),accept:vi.fn(),reject:vi.fn(),edit:vi.fn(),save:vi.fn().mockResolvedValue(undefined)}
 render(<SequenceEditor recordId="" contract={{alphabets:{iupac_dna:{complements:{A:'T',C:'G',G:'C',T:'A'}}}}} onSelect={()=>{}} onAccepted={async()=>{}} onContext={()=>{}} native={native}/>)
 await waitFor(()=>expect(screen.getByLabelText('Name')).toHaveValue('Supplied probe'))
 fireEvent.change(screen.getByLabelText('Name'),{target:{value:'Scientist probe'}})
 fireEvent.click(screen.getByRole('button',{name:'Save oligo and return'}))
 await waitFor(()=>expect(native.save).toHaveBeenCalledWith({operation:'create_oligo',sequence:{...fields.sequence,label:'Scientist probe'},modifications:fields.modifications,vendor:'Supplied vendor'}))
 expect(native.compile).not.toHaveBeenCalled();expect(api.draftApi).not.toHaveBeenCalled();expect(screen.queryByRole('button',{name:/Review and save/})).toBeNull()
})
