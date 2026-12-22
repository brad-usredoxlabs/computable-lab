import {useState} from 'react'
import {patterns,draftPatterns} from '../../../server/src/corpus/DraftPatterns'

export function DraftExamples({query}:{query?:string}){
  const [filter,setFilter]=useState('')
  const examples=query===undefined
    ? patterns.filter(p=>[p.title,p.request,p.validation,p.expected,JSON.stringify(p.response)].join(' ').toLowerCase().includes(filter.trim().toLowerCase()))
    : draftPatterns(query)
  if(query!==undefined&&!examples.length)return null
  return <section aria-label="Built-in corpus examples">
    <strong>Built-in corpus examples</strong>
    <p>Project chat retrieves these examples for individual objectives. They demonstrate software behavior and do not count as scientific references.</p>
    {query===undefined && <label>Search built-in examples
      <input type="search" value={filter} onChange={event=>setFilter(event.target.value)} placeholder="Navigation, clarification, drafts…"/>
    </label>}
    {!examples.length && <p>No matching examples.</p>}
    {examples.map(example=><details key={example.id}>
      <summary>{example.title}</summary>
      <p>{example.request}</p>
      <strong>Starting workspace</strong>
      <pre style={{whiteSpace:'pre-wrap'}}>{JSON.stringify(example.initial,null,2)}</pre>
      <strong>Model response</strong>
      <pre style={{whiteSpace:'pre-wrap'}}>{JSON.stringify(example.response,null,2)}</pre>
      <strong>Validation</strong><p>{example.validation}</p>
      <strong>Expected result</strong><p>{example.expected}</p>
    </details>)}
  </section>
}
