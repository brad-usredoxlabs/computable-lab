// Public, synthetic examples of the draft format. No project data or inventory IDs.
export const patterns = [
  {
    id:'builtin-serial-fields', title:'Serial dilution · Keep answers attached to their fields',
    request:'Draft a serial dilution from Blue rack to Sample plate. The answer to “How many dilution steps (points)?” is 5.',
    response:'Partial draft {"action":"serial_dilution","source":"Blue rack","target":"Sample plate","points":5}. The source and target refer to containers. Keep factor, points and working volume separate. A channel count is not an answer about points. Ask for missing values without repeating confirmed questions.',
  },
  {
    id:'builtin-serial-review', title:'Serial dilution · Review a layout with missing events',
    request:'Review a serial dilution layout. The draft names a material and highlights wells, but the event list is empty.',
    response:'Report “Layout only. No material additions or transfers were generated.” Distinguish material names from source container names. For an incomplete add_material draft, identify the material when asking about missing targetWells or volumeUl. A working volume for the series does not confirm each material amount.',
  },
]

export function draftPatterns(query:string){
  return /\b(?:serial[\s_-]+dilutions?|dilution[\s_-]+series)\b/i.test(query) ? patterns : []
}
