import React,{useMemo,useState} from 'react'
import {createRoot} from 'react-dom/client'
import {BrowserRouter} from 'react-router-dom'
import {OpenTabsProvider} from '../../src/shared/shell/OpenTabsContext'
import {useWorkstateProposalFlow} from '../../src/shared/ai/useWorkstateProposalFlow'
import {WorkstateProposalCard} from '../../src/event-editor/right-pane/ai/WorkstateProposalCard'
import {apiClient} from '../../src/shared/api/client'
function Feedback(){
 const [receipt,setReceipt]=useState('')
 const transport=useMemo(()=>({restore:async()=>null,compile:apiClient.compileWorkstateDraft,accept:apiClient.acceptWorkstateDraft,reject:async()=>{}}),[])
 const flow=useWorkstateProposalFlow({transport,onAccepted:async()=>setReceipt('Saved collection Butters with 5 samples.')})
 return <main style={{padding:16,maxWidth:720,margin:'auto',overflowWrap:'anywhere'}}><button disabled={flow.card?.phase==='saving'} onClick={()=>void flow.proposeWorkstate('gc-review',{operation:'save-gc-sample-collection'})}>Review collection</button><button disabled={flow.card?.phase==='saving'} onClick={()=>void flow.restoreNativeDraft('DRAFT-feedback')}>Restore saved proposal</button>{flow.card&&<WorkstateProposalCard {...flow.card} onAccept={()=>void flow.acceptWorkstate()} onReject={flow.rejectWorkstate}/>}<p data-testid="receipt">{receipt}</p></main>
}
createRoot(document.getElementById('root')!).render(<BrowserRouter><OpenTabsProvider userId="USR-fixture"><Feedback/></OpenTabsProvider></BrowserRouter>)
