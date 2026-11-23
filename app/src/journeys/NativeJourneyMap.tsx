import {RoutedJourneyMap} from './RoutedJourneyMap'
import {useJourneyView} from './useJourneyView'
export function NativeJourneyMap({definition,context,revision='',pendingChanges=0}:{definition:string;context:Record<string,string|undefined>;revision?:string|number;pendingChanges?:number}){
 const {view,error,refresh}=useJourneyView(definition,context,revision)
 if(error)return <p role="alert">Journey evidence is unavailable. {error}<button onClick={refresh}>Refresh journey evidence</button></p>
 if(!view)return <p role="status">Reading journey evidence…</p>
 return <><RoutedJourneyMap model={view} onOpenStep={step=>{const id=view.lanes.flatMap(l=>l.steps).find(s=>s.id===step.id)?.board;const board=[...document.querySelectorAll<HTMLElement>('[data-journey-board]')].find(e=>e.dataset.journeyBoard===id);if(board instanceof HTMLDetailsElement)board.open=true;board?.scrollIntoView?.({block:'start'});board?.focus({preventScroll:true})}}/>{pendingChanges>0&&<p role="status">{pendingChanges} unsaved identity changes. Saved results still use their original assignments.</p>}</>
}
