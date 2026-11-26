/** Real saved-analysis boards; the browser test supplies source-bound HTTP
 * fixtures. Native acceptance and runner behavior have separate server tests. */
import React from 'react'
import {createRoot} from 'react-dom/client'
import {BrowserRouter} from 'react-router-dom'
import {GcAnalysisHistoryBoards} from '../../src/run/gc/GcAnalysisHistory'
import '../../src/run/gc/GcAnalysisPage.css'
const pin=(id:string)=>({id,revisionRef:{id:'REV-'+id}})
const action={actionId:'ACTION-SAVED',adapterId:'gc-analysis',status:'consumed' as const,input:{runId:'RUN-TEST'},workingValues:{fields:{'analysis.annotatedStandardRef':pin('GCSTD-SAVED'),'analysis.collectionRef':pin('GCCOL-SAVED'),'analysis.matrixRef':pin('GCCMP-SAVED')}}}
createRoot(document.getElementById('root')!).render(<BrowserRouter><GcAnalysisHistoryBoards runId="RUN-TEST" taskId="TASK-SAVED" action={action} conversationId="CNV-SAVED" revision={1}/></BrowserRouter>)
