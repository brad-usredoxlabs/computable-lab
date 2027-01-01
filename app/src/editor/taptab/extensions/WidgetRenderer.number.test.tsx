import {it,expect,vi,afterEach} from 'vitest'
import {render,fireEvent,cleanup} from '@testing-library/react'
import {WidgetRenderer} from './WidgetRenderer'
afterEach(cleanup)
it.each(['Enter','Tab','blur'])('commits a number from a numeric widget on %s',event=>{
 const onCommit=vi.fn(),{container}=render(<WidgetRenderer widget="number" value={undefined} readOnly={false} options={null} refKind="default" onCommit={onCommit} onCancel={vi.fn()} onRefSelect={vi.fn()}/> )
 fireEvent.click(container.querySelector('.taptab-widget-value')!)
 const input=container.querySelector('input')!;fireEvent.change(input,{target:{value:'1'}})
 if(event==='blur')fireEvent.blur(input);else fireEvent.keyDown(input,{key:event})
 expect(onCommit).toHaveBeenCalledWith(1)
})
it('retains an empty numeric field as empty rather than inventing zero',()=>{
 const onCommit=vi.fn(),{container}=render(<WidgetRenderer widget="number" value={1} readOnly={false} options={null} refKind="default" onCommit={onCommit} onCancel={vi.fn()} onRefSelect={vi.fn()}/> )
 fireEvent.click(container.querySelector('.taptab-widget-value')!);const input=container.querySelector('input')!
 fireEvent.change(input,{target:{value:''}});fireEvent.keyDown(input,{key:'Enter'})
 expect(onCommit).toHaveBeenCalledWith('');expect(onCommit).not.toHaveBeenCalledWith(0)
})
