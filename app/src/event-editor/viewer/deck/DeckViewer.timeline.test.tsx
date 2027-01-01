import {cleanup,render,screen,within} from '@testing-library/react'
import {afterEach,expect,it,vi} from 'vitest'
import {DeckViewer} from './DeckViewer'
const mocks=vi.hoisted(()=>({state:{} as Record<string,unknown>}))
vi.mock('../../EventEditorContext',()=>({useEventEditor:()=>({state:mocks.state})}))
vi.mock('../../deck/DeckStage',()=>({DeckStage:()=> <div>Deck</div>}))
afterEach(cleanup)
it('shows committed and proposed plate operations with their conditions while keeping other plates separate',()=>{
 const operation={eventId:'incubate',event_type:'incubate',details:{labwareId:'plate1',duration:'24 h',temperature:37,co2Percent:5}}
 mocks.state={loadState:'ready',labwares:{plate1:{name:'Plate One'},plate2:{name:'Plate Two'}},placements:[{labwareId:'plate1'},{labwareId:'plate2'}],focusPlacementId:null,events:[{eventId:'add',event_type:'add_material',details:{labwareId:'plate1'}},operation],preview:{previewEvents:[{eventId:'shake',event_type:'mix',details:{labwareId:'plate2',mode:'orbital_shaking',duration:'5 min',rpm:400}},{eventId:'vortex',event_type:'mix',details:{labwareId:'plate1',mode:'vortex',duration:'30 s'}}]}}
 render(<DeckViewer/>);
 const timeline=screen.getByRole('region',{name:'Plate events'})
 expect(within(timeline).getByText(/Incubate/)).toBeTruthy()
 expect(timeline).toHaveTextContent('24 h');expect(timeline).toHaveTextContent('37 °C');expect(timeline).toHaveTextContent('5% CO₂')
 expect(timeline).toHaveTextContent('Plate One');expect(timeline).toHaveTextContent('Plate Two')
 expect(timeline).toHaveTextContent('Shake');expect(timeline).toHaveTextContent('Vortex');expect(within(timeline).getAllByText('Proposed')).toHaveLength(2)
 expect(timeline).not.toHaveTextContent('add_material')
})
it('does not attribute a reference-less operation to either of two plates or present it as whole-plate work',()=>{
 mocks.state={loadState:'ready',labwares:{plate1:{name:'Plate One'},plate2:{name:'Plate Two'}},placements:[{labwareId:'plate1'},{labwareId:'plate2'}],events:[{eventId:'ambiguous',event_type:'incubate',details:{duration:'24 h'}}],preview:null}
 render(<DeckViewer/>);const timeline=screen.getByRole('region',{name:'Plate events'});expect(timeline).toHaveTextContent('Labware unspecified');expect(timeline).toHaveTextContent('Scope unspecified');expect(timeline).not.toHaveTextContent('Whole labware')
})
