import {render,screen,cleanup} from '@testing-library/react'
import {afterEach,expect,it} from 'vitest'
import {ChatActivity} from './ChatActivity'
afterEach(cleanup)
it('keeps the complete progress trail behind a collapsed activity disclosure',()=>{
 const {container}=render(<ChatActivity events={[{type:'status',message:'Preparing response…'},{type:'status',message:'Inspecting saved evidence…'}]}/>);
 expect(screen.getByText('Activity details')).toBeVisible();expect(container.querySelector('details')?.open).toBe(false);
 expect(screen.getByText('Inspecting saved evidence…')).not.toBeVisible();
});

it('shows the last elapsed time per wait without losing distinct stages', () => {
  const messages = ['Preparing response…', 'Preparing response…', 'Waiting for response… 3s',
    'Waiting for response… 6s', 'Receiving response… 9s', 'Receiving response… 12s']
  render(<ChatActivity events={messages.map(message => ({ type: 'status', message }))} />)
  expect(screen.getAllByRole('listitem', { hidden: true }).map(item => item.textContent))
    .toEqual([messages[0], messages[3], messages[5]])
})
