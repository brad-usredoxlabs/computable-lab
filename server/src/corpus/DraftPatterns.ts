// Shared by the local library and project chat. These synthetic interactions
// contain no private records. Increment revision when changing an example.
export type ObjectiveCheck = 'answer' | 'navigation' | 'preview'
export interface DraftPattern {
  id: string
  revision: number
  title: string
  matches: RegExp
  checks: ObjectiveCheck[]
  initial: Record<string, unknown>
  request: string
  response: Record<string, unknown>
  validation: string
  expected: string
}

const series = /\b(?:serial[\s_-]+dilutions?|dilution[\s_-]+series)\b/i
export const patterns: DraftPattern[] = [
  {
    id:'builtin-navigation', revision:1, title:'Navigation · Open a workspace',
    matches:/\b(?:open|navigate to|switch to|go to|show)\b.*\b(?:workspace|view|editor|dashboard|layout|tab)\b|\bnavigation\b/i,
    checks:['navigation'],
    initial:{active:'project',availableSurfaces:['dashboard']},
    request:'Open the dashboard.',
    response:{intent:'workspace_action',action:{action:'open-surface',surface:'dashboard'}},
    validation:'The requested surface is available. Browser confirmation is pending.',
    expected:'Navigation requested. The active view is unchanged until the browser confirms it.',
  },
  {
    id:'builtin-inspect', revision:1, title:'Workspace inspection · Report the current state',
    matches:/\b(?:inspect|check|read|list|review|identify)\b.*\b(?:records?|workspace|current layout|deck|labware|existing plates?)\b|\bworkspace inspection\b/i,
    checks:['answer'],
    initial:{labwares:[{name:'Demo plate'}],events:[]},
    request:'Inspect the workspace and list the existing plates.',
    response:{intent:'answer',text:'The workspace contains one plate named Demo plate. No events are recorded.'},
    validation:'The name and count match the workspace snapshot.',
    expected:'The workspace remains unchanged.',
  },
  {
    id:'builtin-identify', revision:1, title:'Object identification · Resolve an ambiguous label',
    matches:/\b(?:identify|resolve|match|choose|select|bind|clarify|confirm)\b.*\b(?:plate|labware|container|record|object|source)\b|\b(?:ambiguous|object identification)\b/i,
    checks:['preview','answer'],
    initial:{labels:['Sample north','Sample south']},
    request:'Use the Sample record in my draft.',
    response:{intent:'event_shorthand',clarificationRequests:[{id:'sample-choice',kind:'general',prompt:'Which record do you mean, Sample north or Sample south?',options:[]}]},
    validation:'Two labels match. Neither was selected.',
    expected:'Wait for one choice. Keep both records unchanged.',
  },
  {
    id:'builtin-clarify', revision:1, title:'Clarification · Ask only for the missing decision',
    matches:/\b(?:clarifications?|missing (?:inputs?|decisions?|parameters?)|unanswered questions?|collect parameters)\b/i,
    checks:['preview','answer'],
    initial:{answers:[{question:'Which document?',value:'Report A'}],section:null},
    request:'Prepare the selected section for review.',
    response:{intent:'answer',text:'Which section of Report A should I review?'},
    validation:'The document choice is already known. The section is unknown.',
    expected:'Keep the earlier choice and ask only about the section.',
  },
  {
    id:'builtin-repair', revision:1, title:'Error recovery · Correct a rejected draft',
    matches:/\b(?:validation error|schema error|invalid field|rejected draft|error recovery|repair|retry|rejected shorthand)\b/i,
    checks:['preview'],
    initial:{rejected:{intentId:'sample',actions:[{action:'create_container',label:'Demo plate'}]},diagnostic:'Unknown argument label. Expected labware.'},
    request:'Correct the rejected draft using the supplied name.',
    response:{intent:'event_shorthand',intendedUse:'design',shorthand:'intentId: sample\nactions:\n  - action: create_container\n    labware: Demo plate'},
    validation:'The corrected draft uses labware and retains the original name.',
    expected:'Revalidate the draft. No inventory record has been created.',
  },
  {
    id:'builtin-summary', revision:1, title:'Review · Summarize a previous finding',
    matches:/\b(?:summari[sz]e|summary|report findings|compare findings)\b/i,
    checks:['answer'],
    initial:{findings:['Two records match','One has no title']},
    request:'Summarize the findings in one sentence.',
    response:{intent:'answer',text:'Two records match, and one lacks a title.'},
    validation:'Both findings are present and no correction is claimed.',
    expected:'Read-only summary with no record changes.',
  },
  {
    id:'builtin-serial-fields', revision:2, title:'Serial dilution · Keep answers attached to their fields',
    matches:series, checks:['preview'],
    initial:{answers:[{question:'How many dilution steps (points)?',value:'5'}]},
    request:'Draft a serial dilution from Blue rack to Sample plate.',
    response:{intent:'event_shorthand',intendedUse:'design',shorthand:'intentId: example\nactions:\n  - action: serial_dilution\n    source: Blue rack\n    target: Sample plate\n    points: 5'},
    validation:'The point count comes from its paired answer. The source and target are container names.',
    expected:'Partial draft only. Keep other quantities unresolved and ask only for missing decisions.',
  },
  {
    id:'builtin-serial-review', revision:2, title:'Serial dilution · Review a layout with missing events',
    matches:series, checks:['answer','preview'],
    initial:{highlightedWells:true,events:[],missing:['targetWells','volumeUl']},
    request:'Review the serial dilution layout. Were any transfers generated?',
    response:{intent:'answer',text:'Layout only. No material additions or transfers were generated.'},
    validation:'Highlighted positions are separate from emitted events.',
    expected:'Report the missing fields without assuming the working volume applies to every material.',
  },
]

export function draftPatterns(query:string,check?:ObjectiveCheck){
  const text=query.slice(0,8000).replace(/\s+/g,' ')
  return patterns.filter(p=>(!check||p.checks.includes(check)) && p.matches.test(text))
}
