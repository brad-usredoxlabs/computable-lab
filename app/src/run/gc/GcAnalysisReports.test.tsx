import {useState} from 'react'
import {beforeEach,expect,it,vi} from 'vitest'
import {act,fireEvent,render,screen,waitFor} from '@testing-library/react'
import {GcAnalysisReports,GcReportPublication} from './GcAnalysisReports'
const api=vi.hoisted(()=>({request:vi.fn(),download:vi.fn()}))
vi.mock('../../shared/api/client',()=>({request:api.request}))
vi.mock('./gcReportDownload',()=>({downloadGcReport:api.download}))
const ref={id:'GCCMP-TEST',revisionRef:{id:'REV-TEST'}}
beforeEach(()=>{vi.clearAllMocks();api.download.mockResolvedValue(undefined);api.request.mockResolvedValue({comparisonRef:ref,comparisonTitle:'Saved comparison',completeness:'complete',unresolvedCells:0,summary:'Complete GC report: two compounds.',metric:{id:'selected_area_percent',label:'Selected areas',unit:'%',definition:'Area divided by selected areas in the same sample.'}})})
function publish(){const review=vi.fn().mockResolvedValue(undefined);function Harness(){const [title,setTitle]=useState('My report'),[notes,setNotes]=useState('');return <GcReportPublication runId="RUN-TEST" comparisonRef={ref} metricId="selected_area_percent" includeStandard={false} title={title} notes={notes} disabled={false} onTitle={setTitle} onNotes={setNotes} onReview={review}/>};render(<Harness/>);return review}
it('inspects the accepted report scope without publishing and sends explicit completion through native review',async()=>{
 const review=publish();await screen.findByText('Complete GC report: two compounds.');expect(review).not.toHaveBeenCalled();expect(screen.getByRole('button',{name:'Review report and finish'})).toBeDisabled();fireEvent.change(screen.getByLabelText('GC report notes'),{target:{value:'Reviewed subset only.'}});await act(async()=>fireEvent.click(screen.getByRole('button',{name:'Review report and finish'})));expect(review).toHaveBeenCalledWith({operation:'finish-gc-comparison',runId:'RUN-TEST',comparisonRef:ref,metricId:'selected_area_percent',includeStandard:false,title:'My report',notes:'Reviewed subset only.',completeness:'complete'})
})
it('labels partial report completion explicitly and retains unresolved results',async()=>{
 api.request.mockResolvedValue({completeness:'partial',summary:'Partial GC report: two unresolved cells.',metric:{definition:'Selected-area percentage.'}});const review=publish();await screen.findByText(/will be marked partial/);fireEvent.change(screen.getByLabelText('GC report notes'),{target:{value:'Unresolved peaks are retained.'}});await act(async()=>fireEvent.click(screen.getByRole('button',{name:'Review report and finish'})));expect(review).toHaveBeenCalledWith(expect.objectContaining({completeness:'partial'}))
})
it('keeps accepted reports downloadable after completion and never downloads on mount',async()=>{
 render(<GcAnalysisReports runId="RUN-TEST" reports={[{ref:{id:'GCRPT-TEST'},title:'Saved report',completeness:'complete',available:true,summary:'Accepted subset report',metric:{label:'Area',unit:'pA·min'}}]}/>);expect(api.download).not.toHaveBeenCalled();await act(async()=>fireEvent.click(screen.getByRole('button',{name:'Download CSV'})));expect(api.download).toHaveBeenCalledWith('RUN-TEST','GCRPT-TEST','csv');expect(screen.getByRole('button',{name:'Download printable HTML'})).toBeEnabled();await act(async()=>fireEvent.click(screen.getByRole('button',{name:'Download Markdown'})));expect(api.download).toHaveBeenCalledWith('RUN-TEST','GCRPT-TEST','md')
})
it('shows source and export failures without offering unavailable data or claiming success',async()=>{
 api.download.mockRejectedValue(new Error('Pinned source changed.'));render(<GcAnalysisReports runId="RUN-TEST" reports={[{ref:{id:'GCRPT-A'},title:'Current report',available:true},{ref:{id:'GCRPT-B'},title:'Unavailable report',available:false,diagnostic:'Source access revoked.'}]}/>);expect(screen.getAllByRole('button',{name:'Download JSON'})).toHaveLength(1);await act(async()=>fireEvent.click(screen.getByRole('button',{name:'Download JSON'})));await waitFor(()=>expect(screen.getByText('Pinned source changed.')).toHaveAttribute('role','alert'));expect(screen.getByText('Source access revoked.')).toHaveAttribute('role','alert')
})
