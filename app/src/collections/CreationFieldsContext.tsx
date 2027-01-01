import {createContext,useContext,type ReactNode} from 'react'
interface CreationFields {values:Record<string,unknown>;change:(key:string,value:unknown)=>Promise<void>}
const Context=createContext<CreationFields|null>(null)
export const useCreationFields=()=>useContext(Context)
/** Native forms keep their controls; an installed task supplies durable values. */
export function CreationFieldsProvider({values,change,children}:CreationFields&{children:ReactNode}){return <Context.Provider value={{values,change}}>{children}</Context.Provider>}
