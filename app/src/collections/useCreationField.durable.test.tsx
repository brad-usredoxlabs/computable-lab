import {act,renderHook} from '@testing-library/react'
import {expect,it,vi} from 'vitest'
import {CreationFieldsProvider} from './CreationFieldsContext'
import {useCreationField} from './useCreationField'
it('restores server-owned fields on a fresh device and ignores older acknowledgements while typing',async()=>{
 let resolveFirst:()=>void=()=>{},resolveSecond:()=>void=()=>{}
 const change=vi.fn().mockImplementationOnce(()=>new Promise<void>(resolve=>resolveFirst=resolve)).mockImplementationOnce(()=>new Promise<void>(resolve=>resolveSecond=resolve))
 let values:Record<string,unknown>={'LW-one.rows':'16'}
 const wrapper=({children}:{children:React.ReactNode})=><CreationFieldsProvider values={values} change={change}>{children}</CreationFieldsProvider>
 const first=renderHook(()=>useCreationField('LW-one','rows',''),{wrapper})
 expect(first.result.current[0]).toBe('16')
 act(()=>{first.result.current[1]('2');first.result.current[1]('24')})
 values={'LW-one.rows':'2'};first.rerender();expect(first.result.current[0]).toBe('24')
 await act(async()=>{resolveFirst()});expect(first.result.current[0]).toBe('24')
 values={'LW-one.rows':'24'};await act(async()=>{resolveSecond()});first.rerender()
 expect(change.mock.calls.map(call=>call.slice(0,2))).toEqual([['LW-one.rows','2'],['LW-one.rows','24']])
 first.unmount()
 expect(renderHook(()=>useCreationField('LW-one','rows',''),{wrapper}).result.current[0]).toBe('24')
 expect(localStorage.getItem('cl.creation.default.LW-one.rows')).toBeNull()
})

it('does not create durable edits when loading structurally unchanged native settings',async()=>{
 const change=vi.fn().mockResolvedValue(undefined),parameters={peak_width_s:12,manual_splits:[]};
 const wrapper=({children}:{children:React.ReactNode})=><CreationFieldsProvider values={{'gc.parameters':parameters}} change={change}>{children}</CreationFieldsProvider>;
 const hook=renderHook(()=>useCreationField('gc','parameters',parameters),{wrapper});
 act(()=>hook.result.current[1]({...parameters,manual_splits:[]}));expect(change).not.toHaveBeenCalled();
 await act(async()=>hook.result.current[1]({...parameters,peak_width_s:9}));expect(change).toHaveBeenCalledOnce();expect(change).toHaveBeenCalledWith('gc.parameters',{peak_width_s:9,manual_splits:[]});
})
