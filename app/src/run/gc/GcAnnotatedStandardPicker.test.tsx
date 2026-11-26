import {expect,it,vi} from 'vitest'
import {render,screen,fireEvent} from '@testing-library/react'
import {GcAnnotatedStandardPicker,type AnnotatedStandardOption} from './GcAnnotatedStandardPicker'
const standard:AnnotatedStandardOption={recordId:'GCSTD-TEST',ref:{kind:'record',type:'gc-annotated-standard',id:'GCSTD-TEST',revisionRef:{id:'REV-TEST'}},available:true,payload:{title:'Restek method standard',createdAt:'2026-11-25T12:00:00Z',assignments:[{label:'C6:0 caproate',expected_rt_min:7.345,assignment_state:'provisional'}],unavailable:[{label:'C4:0 butyrate',reason:'Buried in solvent front.'}],unassignedPeaks:[3],unassignedReason:'Unresolved identity.',limitations:['Calibration remains separate.']}}
it('requires explicit selection and shows exact reviewed labels and unavailable reasons',()=>{
 const onSelect=vi.fn();render(<GcAnnotatedStandardPicker standards={[standard]} selectedId="" disabled={false} onSelect={onSelect}/>);
 expect(onSelect).not.toHaveBeenCalled();fireEvent.change(screen.getByLabelText('Annotated standard'),{target:{value:standard.recordId}});expect(onSelect).toHaveBeenCalledWith(standard);
})
it('renders the selected standard without proposing or executing work',()=>{
 const onSelect=vi.fn();render(<GcAnnotatedStandardPicker standards={[standard]} selectedId={standard.recordId} disabled={false} onSelect={onSelect}/>);
 expect(screen.getByText(/C6:0 caproate · 7.345 min/)).toBeInTheDocument();expect(screen.getByText(/C4:0 butyrate: Buried in solvent front/)).toBeInTheDocument();expect(screen.getByText(/Unassigned peaks: 3/)).toBeInTheDocument();expect(screen.getByText('Calibration remains separate.')).toBeInTheDocument();expect(onSelect).not.toHaveBeenCalled();
})
it('makes stale standard evidence unavailable and never substitutes another standard',()=>{
 render(<GcAnnotatedStandardPicker standards={[{...standard,available:false,diagnostic:'A pinned source changed.'}]} selectedId={standard.recordId} disabled={false} onSelect={vi.fn()}/>);
 expect(screen.getByRole('alert')).toHaveTextContent('A pinned source changed.');expect(screen.getByRole('option',{name:/Restek method standard/})).toBeDisabled();
})
