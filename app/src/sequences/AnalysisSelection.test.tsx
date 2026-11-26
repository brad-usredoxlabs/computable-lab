import {cleanup,fireEvent,render,screen} from '@testing-library/react'
import {afterEach,expect,it,vi} from 'vitest'
import {AnalysisSelection} from './AnalysisSelection'
afterEach(cleanup)
const rows=[{sequenceId:'A',aligned:'A-CG',coordinateMap:[1,null,2,3]},{sequenceId:'B',aligned:'ATCG',coordinateMap:[1,2,3,4]}]
it('publishes explicit row and inclusive column selection without changing saved residues or maps',()=>{
 const change=vi.fn(),before=JSON.stringify(rows);render(<AnalysisSelection rows={rows} labels={{A:'Target'}} onChange={change}/>);
 fireEvent.click(screen.getByLabelText('Inspect Target'));fireEvent.change(screen.getByLabelText('Inspection start column'),{target:{value:'2'}});fireEvent.change(screen.getByLabelText('Inspection end column'),{target:{value:'3'}});
 expect(change).not.toHaveBeenCalled();fireEvent.click(screen.getByRole('button',{name:'Apply inspection selection'}));expect(change).toHaveBeenCalledWith({sequenceIds:['A'],start:2,end:3});expect(JSON.stringify(rows)).toBe(before);
})
it('refuses invalid ranges and freezes selection during a native save',()=>{
 const change=vi.fn(),view=render(<AnalysisSelection rows={rows} onChange={change}/>);fireEvent.change(screen.getByLabelText('Inspection end column'),{target:{value:'8'}});expect(screen.getByRole('button',{name:'Apply inspection selection'})).toBeDisabled();
 view.rerender(<AnalysisSelection rows={rows} onChange={change} disabled/>);expect(screen.getByLabelText('Inspection start column')).toBeDisabled();expect(change).not.toHaveBeenCalled();
})
