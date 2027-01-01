import React from 'react'
import {createRoot} from 'react-dom/client'
import {BrowserRouter} from 'react-router-dom'
import {RoutedJourneyMap} from '../../src/journeys/RoutedJourneyMap'
import type {JourneyMapModel} from '../../src/journeys/JourneyMap'
import '../../src/shared/styles/tokens.css'
import '../../src/shared/shell/AppShell.css'

const model:JourneyMapModel={id:'browser-fixture',title:'Synthetic stock creation journey',currentStepId:'solvent',lanes:[
 {id:'main',label:'Main journey',steps:[{id:'wells',label:'Select wells',description:'E2:H7, 1 µL per well',status:'completed'},{id:'stock',label:'Choose stock',description:'The compound and concentration remain in the parent form.',status:'waiting'},{id:'review',label:'Review addition',description:'Review the final proposed addition.',status:'expected'},{id:'apply',label:'Apply to plate',description:'Explicitly save the reviewed addition.',status:'expected'}]},
 {id:'stock-ingredients',label:'Create stock',parentStepId:'stock',steps:[{id:'compound',label:'Identify compound',description:'Saved compound concept identity.',status:'completed',sources:[{recordId:'MAT-1',label:'Compound',revision:'rev-1'}]},{id:'solvent',label:'Acquire solvent',description:'Choose the missing solvent identity.',status:'current'},{id:'save',label:'Save stock',description:'Save the formulation and return to the parent.',status:'expected'}]},
]}

/** Test-only fixture for the documented paper-ingestion case. Never mirrored
 * into production code; the paper text exists solely for browser verification. */
const paperModel:JourneyMapModel={id:'paper-fixture',title:'Take me to the paper ingestion',currentStepId:'review-claims',lanes:[
 {id:'main',label:'Paper ingestion',steps:[
  {id:'locate',label:'Locate paper',description:'Find the source article and pin its identity.',status:'completed'},
  {id:'review-claims',label:'Review and save paper claims',description:'Review a finding against its pinned PDF and save the selected claims and evidence.',detail:'Unfinished values remain with the native tool.',status:'current',canOpen:true},
  {id:'run-prediction',label:'Run prediction from claims',description:'Project saved claims onto the prediction board.',status:'expected'}]},
]}

/** Test-only fixture mirroring the real single-step Paper Intake projection:
 * exactly one milestone, `current`, no attention. Must render one dot + one
 * visible label, never collapsed. */
const singleStepModel:JourneyMapModel={id:'paper-single-fixture',title:'Take me to the paper ingestion',currentStepId:'review-claims',lanes:[
 {id:'main',label:'Paper ingestion',steps:[
  {id:'review-claims',label:'Review and save paper claims',description:'Review a finding against its pinned PDF and save the selected claims and evidence.',detail:'Unfinished values remain with the native tool.',status:'current',canOpen:true}]},
]}

export function mount(){
 document.body.style.margin='0'
 const params=new URLSearchParams(window.location.search)
 const scenario=params.get('case')
 const chosen=scenario==='paper'?paperModel:scenario==='single-step'?singleStepModel:model
 const theme=params.get('theme')==='dark'?'dark':'light'
 createRoot(document.getElementById('root')!).render(<BrowserRouter><div className="cl-app" data-theme={theme} style={{position:'static',display:'block',minHeight:'100vh',overflow:'visible'}}><main style={{maxWidth:1000,margin:'0 auto'}}><RoutedJourneyMap model={chosen} onOpenStep={step=>{(window as unknown as {__journeyOpened?:string}).__journeyOpened=step.label}}/></main></div></BrowserRouter>)
}