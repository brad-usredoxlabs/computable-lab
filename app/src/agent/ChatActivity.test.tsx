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

it('keeps the latest counts and quiet time without repeating every heartbeat', () => {
  const messages = ['Model is thinking · 23 updates… 3s', 'Model is thinking · 95 updates… 6s',
    'Waiting for more data (6s since last update)… 12s', 'Waiting for more data (9s since last update)… 15s',
    'Preparing a tool request · 99 updates… 18s']
  render(<ChatActivity events={messages.map(message => ({ type: 'status', message }))} />)
  expect(screen.getAllByRole('listitem', { hidden: true }).map(item => item.textContent))
    .toEqual([messages[1], messages[3], messages[4]])
})
