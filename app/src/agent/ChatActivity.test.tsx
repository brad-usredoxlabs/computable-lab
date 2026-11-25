import {render,screen,cleanup} from '@testing-library/react'
import {afterEach,expect,it} from 'vitest'
import {ChatActivity} from './ChatActivity'
afterEach(cleanup)
it('keeps the complete progress trail behind a collapsed activity disclosure',()=>{
 const {container}=render(<ChatActivity events={[{type:'status',message:'Preparing response…'},{type:'status',message:'Inspecting saved evidence…'}]}/>);
 expect(screen.getByText('Activity details')).toBeVisible();expect(container.querySelector('details')?.open).toBe(false);
 expect(screen.getByText('Inspecting saved evidence…')).not.toBeVisible();
});
