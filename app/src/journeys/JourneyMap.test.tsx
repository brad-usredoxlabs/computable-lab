import {cleanup,fireEvent,render,screen,within} from '@testing-library/react'
import {afterEach,expect,it,vi} from 'vitest'
import {MemoryRouter,useLocation} from 'react-router-dom'
import {JourneyMap,type JourneyMapModel} from './JourneyMap'
import {RoutedJourneyMap} from './RoutedJourneyMap'

afterEach(cleanup)
it('does not call an active original request complete merely because its native intake steps were saved',()=>{
 render(<JourneyMap model={{id:'TASK',title:'Add material to the plate',status:'active',lanes:[{id:'main',label:'Intake',steps:[{id:'material',label:'Choose material',description:'Saved identity; Apply remains explicit.',status:'completed',completion:'saved'}]}]}}/>)
 expect(screen.getByText('Steps saved · original request pending')).toBeVisible();expect(screen.queryByText('Journey complete')).toBeNull()
})
const model:JourneyMapModel={id:'TASK-1',title:'Add a stock',currentStepId:'solvent',lanes:[
 {id:'main',label:'Main journey',steps:[{id:'select',label:'Select wells',description:'E2:H7 at 1 µL per well',status:'completed'},{id:'stock',label:'Choose stock',description:'Parent stock fields retained',status:'waiting'},{id:'apply',label:'Apply addition',description:'An explicit Apply is still required',status:'expected'}]},
 {id:'ingredients',label:'Create stock',parentStepId:'stock',steps:[{id:'compound',label:'Identify compound',description:'Saved Bezafibrate identity',status:'completed',sources:[{recordId:'MAT-1',label:'Compound',revision:'rev-1'}]},{id:'solvent',label:'Acquire solvent',description:'Find ethanol',status:'current'}]},
]}
it('inspects completed and expected steps while preserving the actual current position',()=>{
 const open=vi.fn();render(<JourneyMap model={model} onOpenStep={open}/>)
 const current=screen.getByRole('button',{name:/Acquire solvent You are here/})
 fireEvent.click(screen.getByRole('button',{name:/Select wells Done/}))
 expect(current).toHaveAttribute('aria-current','step');expect(current).toHaveAttribute('aria-pressed','false')
 expect(screen.getByRole('heading',{name:'Viewing: Select wells'})).toBeVisible()
 fireEvent.click(screen.getByRole('button',{name:/Apply addition Expected/}))
 expect(screen.getByText('An explicit Apply is still required')).toBeVisible();expect(open).not.toHaveBeenCalled()
 fireEvent.click(screen.getByRole('button',{name:'Return to current'}))
 expect(current).toHaveAttribute('aria-pressed','true');expect(open).not.toHaveBeenCalled()
})
it('exposes pinned saved references when inspecting a completed ingredient',()=>{
 render(<JourneyMap model={model}/>);fireEvent.click(screen.getByRole('button',{name:/Identify compound Done/}))
 const link=screen.getByRole('link',{name:'Compound · MAT-1',hidden:true})
 expect(link).toHaveAttribute('href','/record/MAT-1');expect(screen.getByText('rev-1')).toBeInTheDocument()
})
it('keeps the active branch expanded and can expand completed branches',()=>{
 const completed:JourneyMapModel={...model,currentStepId:'apply',lanes:model.lanes.map(lane=>({...lane,steps:lane.steps.map(step=>({...step,status:step.id==='apply'?'current':'completed'}))}))}
 render(<JourneyMap model={completed}/>);expect(screen.queryByRole('button',{name:/Identify compound/})).toBeNull()
 fireEvent.click(screen.getByRole('button',{name:'Show completed steps'}))
 expect(screen.getByRole('button',{name:/Identify compound Done/})).toBeVisible()
 expect(screen.getByRole('list',{name:'Create stock'}).closest('[data-parent-step]')).toHaveAttribute('data-parent-step','stock')
})
it('retains a viewed position across reload while preserving task and workspace query parameters',()=>{
 function Location(){return <output data-testid="url">{useLocation().search}</output>}
 const {unmount}=render(<MemoryRouter initialEntries={['/lab/formulations/new?agentConversation=CNV&agentTask=TASK-1&ws=run%3ARUN']}><RoutedJourneyMap model={model}/><Location/></MemoryRouter>)
 fireEvent.click(screen.getByRole('button',{name:/Select wells Done/}))
 const search=screen.getByTestId('url').textContent!
 expect(new URLSearchParams(search).get('agentConversation')).toBe('CNV');expect(new URLSearchParams(search).get('ws')).toBe('run:RUN')
 unmount();render(<MemoryRouter initialEntries={['/lab/formulations/new'+search]}><RoutedJourneyMap model={model}/></MemoryRouter>)
 expect(screen.getByRole('heading',{name:'Viewing: Select wells'})).toBeVisible()
 expect(screen.getByRole('button',{name:/Acquire solvent/})).toHaveAttribute('aria-current','step')
})
it('defaults to a compact strip: title and one current cue visible, detail collapsed behind an explicit Details control',()=>{
 render(<JourneyMap model={model}/>)
 expect(screen.getByRole('heading',{name:'Add a stock'})).toBeVisible()
 expect(screen.queryByRole('heading',{name:'Journey Map'})).toBeNull()
 expect(screen.getByText('Current: Acquire solvent')).toBeVisible()
 expect(screen.getByText('Find ethanol')).not.toBeVisible()
 const toggle=screen.getByRole('button',{name:'Details'})
 expect(toggle).toHaveAttribute('aria-expanded','false')
 fireEvent.click(toggle)
 expect(toggle).toHaveAttribute('aria-expanded','true')
 expect(screen.getByText('Find ethanol')).toBeVisible()
 fireEvent.click(toggle)
 expect(toggle).toHaveAttribute('aria-expanded','false')
 expect(screen.getByText('Find ethanol')).not.toBeVisible()
})
it('opens detail on milestone click, dismisses with Escape, and restores focus to the Details control',()=>{
 render(<JourneyMap model={model}/>)
 fireEvent.click(screen.getByRole('button',{name:/Select wells Done/}))
 expect(screen.getByRole('heading',{name:'Viewing: Select wells'})).toBeVisible()
 expect(screen.getByText('E2:H7 at 1 µL per well')).toBeVisible()
 const toggle=screen.getByRole('button',{name:'Details'})
 fireEvent.keyDown(toggle,{key:'Escape'})
 expect(screen.getByText('E2:H7 at 1 µL per well')).not.toBeVisible()
 expect(document.activeElement).toBe(toggle)
 fireEvent.click(screen.getByRole('button',{name:/Select wells Done/}))
 expect(screen.getByText('E2:H7 at 1 µL per well')).toBeVisible()
})
it('shows hover and keyboard-focus tooltips so nothing depends on hover alone',()=>{
 render(<JourneyMap model={model}/>)
 const milestone=screen.getByRole('button',{name:/Acquire solvent You are here/})
 expect(screen.queryByRole('tooltip')).toBeNull()
 fireEvent.mouseEnter(milestone)
 expect(screen.getByRole('tooltip')).toHaveTextContent('Find ethanol')
 fireEvent.mouseLeave(milestone)
 fireEvent.focus(milestone)
 expect(screen.getByRole('tooltip')).toHaveTextContent('Find ethanol')
 fireEvent.blur(milestone)
 expect(screen.queryByRole('tooltip')).toBeNull()
})
it('keeps long labels accessible while showing a truncated visible rail label with the full accessible name',()=>{
 const full='Determine whether the conditioned medium from differentiated adipocytes still potentiates the PPARα-dependent ROS assertion'
 const long:JourneyMapModel={id:'L',title:'Long labels',currentStepId:'long',lanes:[{id:'main',label:'Main',steps:[{id:'long',label:full,description:'Long label case',status:'current'}]}]}
 render(<JourneyMap model={long}/>)
 const milestone=screen.getByRole('button',{name:new RegExp('Determine whether the conditioned medium')})
 expect(milestone).toHaveAttribute('aria-label',expect.stringContaining('Determine whether'))
 // Visible semantic label: an anonymous dot navigator is not acceptable.
 const label=milestone.querySelector('.journey-map__label')
 expect(label).not.toBeNull()
 expect(label).toHaveTextContent(full)
 expect(label!.textContent!.length).toBe(full.length) // truncation is CSS-only; the DOM keeps the full text
 expect(screen.getByText(`Current: ${full}`)).toBeVisible()
})
it('shows a visible label for the current milestone before any interaction',()=>{
 render(<JourneyMap model={model}/>)
 const current=screen.getByRole('button',{name:'Acquire solvent You are here'})
 expect(current).toHaveAttribute('aria-current','step')
 const label=current.querySelector('.journey-map__label')
 expect(label).not.toBeNull();expect(label).toHaveTextContent('Acquire solvent')
 // Nearby completed steps keep labels too; detail text stays secondary.
 expect(screen.getByRole('button',{name:'Select wells Done'}).querySelector('.journey-map__label')).toHaveTextContent('Select wells')
 expect(screen.getByText('Find ethanol')).not.toBeVisible()
 expect(screen.getByRole('region',{name:'Journey Map'})).not.toBeNull()
})
it('shows dependent attention without moving the current marker or inventing completion',()=>{
 const changed=structuredClone(model);changed.lanes[0]!.steps[2]!.attention='Stock changed; review the proposed addition.'
 render(<JourneyMap model={changed}/>);fireEvent.click(screen.getByRole('button',{name:/Apply addition/}))
 expect(screen.getByText('Stock changed; review the proposed addition.')).toBeVisible()
 expect(screen.getByRole('button',{name:/Acquire solvent/})).toHaveAttribute('aria-current','step')
 expect(within(screen.getByRole('navigation',{name:'Journey steps'})).getByRole('button',{name:/Apply addition Expected/})).toBeVisible()
})
it('shows an unstarted plan without selecting the last stop and previews the first on Details',()=>{
 const steps=['First','Last'].map(label=>({id:label,label,description:label+' preview',status:'expected' as const}))
 render(<JourneyMap guidance={{label:'Blocked',message:'Check chat'}} model={{id:'p',title:'Review',status:'active',lanes:[{id:'main',label:'Review steps',steps}]}}/>)
 expect(screen.getByText('Blocked')).toBeVisible()
 expect(screen.queryByRole('button',{pressed:true})).toBeNull()
 fireEvent.click(screen.getByRole('button',{name:'Details'}))
 expect(screen.getByText('First preview')).toBeVisible()
 expect(document.querySelector('[aria-current=step]')).toBeNull()
})

it('inspects a previous stop without opening another form or advancing the journey',()=>{
 const open=vi.fn()
 render(<JourneyMap onOpenStep={open} model={{id:'review',title:'Review',currentStepId:'product',lanes:[{id:'main',label:'Main',steps:[
  {id:'def',status:'completed',label:'Definition',description:'Saved dimensions',sources:[{label:'Plate',recordId:'PLATE-1'}]},
  {id:'product',status:'current',label:'Product',description:'Product draft'}
 ]}]}}/>)
 fireEvent.click(screen.getByRole('button',{name:'Previous stop: Definition'}))
 expect(screen.getByText('Saved dimensions')).toBeVisible()
 expect(screen.getByText(/Plate · PLATE-1/)).toBeVisible()
 expect(screen.getByRole('button',{name:'Product You are here'})).toHaveAttribute('aria-current','step')
 fireEvent.click(screen.getByText('Return to current'))
 expect(open).not.toHaveBeenCalled()
})
