import './sourceDiscovery.css'
import { useMemo } from 'react'
import { SurfaceChatBridge } from '../shared/shell/SurfaceChatBridge'
import type { AiContext } from '../types/aiContext'
import { parse } from 'yaml'
import raw from '../../../config/journey/source-discovery.yaml?raw'
import { apiClient, type GraphLemurPdfSearchResponse } from '../shared/api/client'

export const discovery = parse(raw) as {
  board: 'add-source'
  preferExisting: boolean
  purposes: Record<string, { label: string }>
}
export type SavedSource = { recordId: string; title: string; vendor?: string }
export type SearchInfo = GraphLemurPdfSearchResponse['discovery']
export type LibraryJob = {
  id: string
  name: string
  state: 'failed' | 'waiting' | 'reading' | 'saved'
  url?: string
  issue?: string
  recordId?: string
}
export type SearchContext = {
  jobs: LibraryJob[]
  refresh: () => void
  studyId?: string
  questionId?: string
  recent: SavedSource[]
  loading: boolean
  unavailable: boolean
  open: (id: string) => void
  purpose?: string
  query?: string
}

export function SourceChat({purpose,query,info,titles}:{purpose:string; query:string; info:SearchInfo; titles:string[]}) {
  const context = useMemo<AiContext>(() => ({
    surface:'ingestion',
    summary:'Add a source. Help refine the document search. The user chooses which document to save.',
    surfaceContext: {mode:'source-discovery',purpose,query,search:info,resultTitles:titles.slice(0,5)}
  }),[purpose,query,info,JSON.stringify(titles)])
  return <SurfaceChatBridge host="add-source" base={{context,scope:'add-source'}} />
}

export function linkInSearch(query: string) {
  return /https?:\/\//i.test(query)
}

export function matches(query: string, sources: SavedSource[]) {
  const terms = query.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []
  if (!discovery.preferExisting || !terms.length) return []
  return sources.filter(source => {
    const text = [source.title,source.vendor,source.recordId].join(' ').toLowerCase()
    return terms.every(term => text.includes(term))
  }).slice(0,5)
}

export async function findSaved(query: string) {
  const result = await apiClient.listRecordsByKind('vendor-pdf', 100)
  return matches(query,result.records.map(({recordId,payload}) => {
    const doc = payload as {title?: string; source?: {vendor?:string}}
    return { recordId, title: doc.title || recordId, vendor: doc.source?.vendor }
  }))
}

export function SavedMatches({items,open,web,disabled,unavailable}:{
  unavailable?: boolean
  items: SavedSource[]; open:(id:string)=>void; web:()=>void; disabled:boolean
}) {
  if (!items.length && !unavailable) return null
  return <div className="source-matches">
    <strong>{unavailable ? 'Could not check saved documents.' : 'Already in your lab'}</strong>
    {items.map(item => <button disabled={disabled} key={item.recordId} type="button" onClick={()=>open(item.recordId)}>
      {item.title} · {item.recordId}
    </button>)}
    <button disabled={disabled} type="button" onClick={web}>Search the web instead</button>
  </div>
}
export function SearchDetails({info}:{info:SearchInfo}) {
  return info ? <details className="source-plan">
    <summary>{info.planned ? 'AI-assisted search' : 'Standard search'} · {discovery.purposes[info.purpose]?.label}{info.ranked ? ' · AI ranked' : ''}</summary>
    <p>Sent to Exa — {info.searchQuery}</p>
    <p>Check the original before choosing a source. Search results are suggestions.</p>
  </details> : null
}
