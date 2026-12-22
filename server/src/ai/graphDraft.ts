export type DraftGraph = {id:string; labwares:Array<{labwareId:string;labwareType:string;name?:string}>;
  events:Array<{eventId:string;event_type:string;details:Record<string,unknown>}>}
export type GraphDraft = {status:'proposal'; graph:DraftGraph; citationIds:string[]} |
  {status:'blocked'; reason:string}
