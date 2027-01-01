import {render,screen,fireEvent,cleanup} from '@testing-library/react'
import {afterEach,it,expect,vi} from 'vitest'
import {GcIntegrationFailure,integrationFailure} from './GcIntegrationFailure'
afterEach(cleanup)
it('explains the refusal and runs recovery only on an explicit action, retaining raw diagnostics',()=>{
 const error='AGENT_INTERACTION: SPLIT_OUTSIDE_PEAK: declared split(s) at [44.529] min do not fall inside any detected peak window',remove=vi.fn(),previous=vi.fn(),adjust=vi.fn();render(<GcIntegrationFailure error={error} onAdjust={adjust} onRemove={remove} onPrevious={previous}/>);expect(remove).not.toHaveBeenCalled();expect(screen.getByRole('alert')).toHaveTextContent('44.529');fireEvent.click(screen.getByRole('button',{name:'Remove the refused split and re-integrate'}));expect(remove).toHaveBeenCalledOnce();expect(previous).not.toHaveBeenCalled();expect(integrationFailure(error).times).toEqual([44.529]);expect(screen.getByText('Technical diagnostics')).toBeVisible()
})
