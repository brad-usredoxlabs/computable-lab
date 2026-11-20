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
