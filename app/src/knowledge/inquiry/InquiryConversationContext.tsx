import { createContext, useContext, useEffect, useState, type ReactNode } from 'react'
import type { HistoryView, Proposal } from './history'
import type { Scope } from './InquiryEvidence'

export interface Selection extends Scope {
  view: HistoryView
  review: (proposal: Proposal) => void
  reviewing: boolean
  select: (id: string) => void
}

const Context = createContext<{
  selection: Selection | null
  publish: (selection: Selection | null) => void
  attached: boolean
  attach: (active: boolean) => void
} | null>(null)

export const useInquiryConversation = () => useContext(Context)

export function InquiryConversationProvider({ children }: { children: ReactNode }) {
  const [selection, publish] = useState<Selection | null>(null)
  const [attached, attach] = useState(false)
  useEffect(() => { if (!selection) attach(false) }, [selection])
  return <Context.Provider value={{ selection, publish, attached, attach }}>{children}</Context.Provider>
}
