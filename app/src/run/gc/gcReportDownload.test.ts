import {afterEach,expect,it,vi} from 'vitest'
import {downloadGcReport} from './gcReportDownload'
vi.mock('../../shared/api/base',()=>({API_BASE:'/api',getCurrentUserId:()=> 'USR-SYNTHETIC',getSessionToken:()=> 'synthetic-session'}))
afterEach(()=>{vi.restoreAllMocks();vi.unstubAllGlobals();vi.useRealTimers()})
it('downloads only the explicitly requested format with the current actor/session and releases the blob URL',async()=>{
 vi.useFakeTimers();const fetch=vi.fn().mockResolvedValue(new Response('compound,value\r\nA,0\r\n',{status:200})),create=vi.fn().mockReturnValue('blob:synthetic'),revoke=vi.fn();vi.stubGlobal('fetch',fetch);vi.stubGlobal('URL',{createObjectURL:create,revokeObjectURL:revoke});
 let clicked:HTMLAnchorElement|undefined;vi.spyOn(HTMLAnchorElement.prototype,'click').mockImplementation(function(this:HTMLAnchorElement){clicked=this})
 await downloadGcReport('RUN-TEST','GCRPT-TEST','csv');expect(fetch).toHaveBeenCalledWith('/api/runs/RUN-TEST/gc-reports/GCRPT-TEST/download?format=csv',{headers:{'x-user-id':'USR-SYNTHETIC','x-cl-session':'synthetic-session'},cache:'no-store'});expect(clicked?.download).toBe('GCRPT-TEST.csv');expect(clicked?.href).toBe('blob:synthetic');expect(document.querySelector('a[download]')).toBeNull();vi.runAllTimers();expect(revoke).toHaveBeenCalledWith('blob:synthetic')
})
it('surfaces source or permission errors before creating a local download',async()=>{
 const create=vi.fn();vi.stubGlobal('fetch',vi.fn().mockResolvedValue(new Response(JSON.stringify({error:'GC_REPORT_UNAVAILABLE',message:'Pinned source changed.'}),{status:422,headers:{'Content-Type':'application/json'}})));vi.stubGlobal('URL',{createObjectURL:create,revokeObjectURL:vi.fn()});await expect(downloadGcReport('RUN-TEST','GCRPT-TEST','json')).rejects.toThrow(/Pinned source changed/);expect(create).not.toHaveBeenCalled()
})
