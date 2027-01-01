import {cleanup,render,screen} from '@testing-library/react'
import {afterEach,expect,it} from 'vitest'
import {gcAssignmentChanges,GcAssignmentChanges} from './GcAssignmentChanges'
afterEach(cleanup)
const saved=(peak:number,run='ANR-1')=>({label:'C6:0 caproate',compound_ref:{id:'FAME:6',label:'C6:0 caproate'},assignment_state:'provisional',rt_window_min:.15,provenance:{source_run_ref:{id:run},source_peak_label:String(peak)}})
const draft={compoundRef:{id:'FAME:6',label:'C6:0 caproate'},state:'confirmed',rtWindowMin:.15}
it('summarizes 36 status-only changes and exposes each peak without pretending names changed',()=>{
 const changes=gcAssignmentChanges({saved:Array.from({length:36},(_,i)=>saved(i+1)),drafts:Object.fromEntries(Array.from({length:36},(_,i)=>[i+1,draft])),cleared:{},runId:'ANR-1'})
 expect(changes).toHaveLength(36);expect(changes.every(c=>c.fields.length===1&&c.fields[0].label==='Status')).toBe(true)
 render(<GcAssignmentChanges changes={changes}/>);expect(screen.getByText('36 status changes: suggested → confirmed.')).toBeVisible()
 expect(screen.getByText('Peak 36 · C6:0 caproate')).toBeInTheDocument()
})
it('reports identity, status, RT-window changes and removals only for the selected source',()=>{
 const changes=gcAssignmentChanges({saved:[saved(1),saved(2),saved(3,'ANR-other')],drafts:{1:{...draft,compoundRef:{id:'FAME:8',label:'C8:0 caprylate'},rtWindowMin:.2},3:{...draft,sourceRunId:'ANR-other'}},cleared:{2:true},runId:'ANR-1'})
 expect(changes.map(c=>c.peak)).toEqual([1,2]);expect(changes[0].fields.map(f=>f.label)).toEqual(['Identity','Status','RT matching window'])
 expect(changes[1].fields).toContainEqual({label:'Status',before:'suggested',after:'unassigned'})
})
it('does not count an unchanged saved confirmation as a new change',()=>{
 expect(gcAssignmentChanges({saved:[{...saved(1),assignment_state:'verified'}],drafts:{1:draft},cleared:{}})).toEqual([])
})
