import React from 'react'
import {createRoot} from 'react-dom/client'
import {BrowserRouter} from 'react-router-dom'
import {RoutedJourneyMap} from '../../src/journeys/RoutedJourneyMap'
import type {JourneyMapModel} from '../../src/journeys/JourneyMap'
import '../../src/shared/styles/tokens.css'
import '../../src/shared/shell/AppShell.css'

const model:JourneyMapModel={id:'browser-fixture',title:'Synthetic stock creation journey',currentStepId:'solvent',lanes:[
 {id:'main',label:'Main journey',steps:[{id:'wells',label:'Select wells',description:'E2:H7, 1 µL per well',status:'completed'},{id:'stock',label:'Choose stock',description:'The compound and concentration remain in the parent form.',status:'waiting'},{id:'review',label:'Review addition',description:'Review the final proposed addition.',status:'expected'},{id:'apply',label:'Apply to plate',description:'Explicitly save the reviewed addition.',status:'expected'}]},
 {id:'stock-ingredients',label:'Create stock',parentStepId:'stock',steps:[{id:'compound',label:'Identify compound',description:'Saved compound concept identity.',status:'completed'},{id:'solvent',label:'Acquire solvent',description:'Choose the missing solvent identity.',status:'current'},{id:'save',label:'Save stock',description:'Save the formulation and return to the parent.',status:'expected'}]},
]}
export function mount(){
 document.body.style.margin='0'
 createRoot(document.getElementById('root')!).render(<BrowserRouter><div className="cl-app" data-theme="light" style={{position:'static',display:'block',minHeight:'100vh',overflow:'visible'}}><main style={{maxWidth:1000,margin:'0 auto'}}><RoutedJourneyMap model={model}/></main></div></BrowserRouter>)
}
