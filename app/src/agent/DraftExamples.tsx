import {patterns,draftPatterns} from '../../../server/src/corpus/DraftPatterns'

export function DraftExamples({query}:{query?:string}){
  const examples=query===undefined?patterns:draftPatterns(query)
  if(!examples.length)return null
  return <section aria-label="Built-in corpus examples">
    <strong>Built-in corpus examples</strong>
    <p>These examples show how chat represents drafts. They are not scientific references.</p>
    {examples.map(example=><details key={example.id}>
      <summary>{example.title}</summary>
      <p>{example.request}</p>
      <p>{example.response}</p>
    </details>)}
  </section>
}
