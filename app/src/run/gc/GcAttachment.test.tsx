import {act,cleanup,fireEvent,render,screen,waitFor} from '@testing-library/react'
import {afterEach,expect,it,vi} from 'vitest'
import {apiClient} from '../../shared/api/client'
import {GcAttachment} from './GcReviewPage'
vi.mock('../../shared/api/client',()=>({request:vi.fn(),apiClient:{listStorageDevices:vi.fn(),browseStorage:vi.fn(),previewGcIntegration:vi.fn()}}))
afterEach(()=>{cleanup();vi.clearAllMocks()})
const view={run:{recordId:'RUN'},packages:[],methods:[]} as any
it('loads an already opened picker when its default storage device arrives, without scientific work',async()=>{
 let resolve!:(value:any)=>void;vi.mocked(apiClient.listStorageDevices).mockReturnValue(new Promise(r=>{resolve=r}));vi.mocked(apiClient.browseStorage).mockResolvedValue({path:'',entries:[{name:'STANDARD.D',path:'STANDARD.D',isDirectory:true}]} as any)
 const review=vi.fn();render(<GcAttachment view={view} disabled={false} review={review}/>);fireEvent.click(screen.getByRole('button',{name:'Choose standard .D…'}));expect(apiClient.browseStorage).not.toHaveBeenCalled();await act(async()=>resolve({devices:[{id:'gc-storage',label:'GC storage',default:true}]}));await screen.findByRole('button',{name:'📦 STANDARD.D'});expect(apiClient.browseStorage).toHaveBeenCalledWith('gc-storage','');expect(review).not.toHaveBeenCalled();expect(apiClient.previewGcIntegration).not.toHaveBeenCalled()
})
it('browses a newly selected device once while the picker remains open',async()=>{
 vi.mocked(apiClient.listStorageDevices).mockResolvedValue({devices:[{id:'gc-storage',label:'GC storage',default:true},{id:'second',label:'Second storage',default:false}]} as any);vi.mocked(apiClient.browseStorage).mockResolvedValue({path:'',entries:[]} as any);render(<GcAttachment view={view} disabled={false} review={vi.fn()}/>);await waitFor(()=>expect(screen.getByRole('button',{name:'Choose standard .D…'})).toBeEnabled());fireEvent.click(screen.getByRole('button',{name:'Choose standard .D…'}));await waitFor(()=>expect(apiClient.browseStorage).toHaveBeenCalledWith('gc-storage',''));fireEvent.change(screen.getByLabelText('Storage device'),{target:{value:'second'}});await waitFor(()=>expect(apiClient.browseStorage).toHaveBeenLastCalledWith('second',''));expect(vi.mocked(apiClient.browseStorage).mock.calls.filter(([id])=>id==='second')).toHaveLength(1)
})
