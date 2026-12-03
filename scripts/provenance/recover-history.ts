/** Run against an already running owner. Default is a bounded, read-only inventory.
 * Never initializes a second application over live data or publishes scientific records. */
import {open} from 'node:fs/promises';
const args=process.argv.slice(2),options:Record<string,string>={};let apply=false,restart=false;
for(let i=0;i<args.length;i++){
 const key=args[i]!;
 if(key==='--apply'){apply=true;continue;}if(key==='--restart'){restart=true;continue;}
 if(!['--url','--actor','--pages','--limit','--report'].includes(key)||!args[i+1]||args[i+1]!.startsWith('--'))throw new Error('Usage: recover-history.ts --url URL --actor USER [--pages N] [--limit 1..20] [--report NEW_FILE] [--apply] [--restart]');
 options[key]=args[++i]!;
}
if(!options['--url']||!options['--actor'])throw new Error('The existing server URL and resolved user identity are required.');
const url=new URL(options['--url']);if(!['http:','https:'].includes(url.protocol)||url.username||url.password||url.search||url.hash)throw new Error('Use a server URL without credentials or query parameters.');
const pages=Number(options['--pages']??1),limit=Number(options['--limit']??20);
if(!Number.isInteger(pages)||pages<1||pages>1000||!Number.isInteger(limit)||limit<1||limit>20)throw new Error('Choose 1..1000 pages and a limit of 1..20.');
const headers:Record<string,string>={'content-type':'application/json','x-user-id':options['--actor']};
if(process.env['COMPUTABLE_SESSION_TOKEN'])headers['x-cl-session']=process.env['COMPUTABLE_SESSION_TOKEN'];
const report:{mode:string;actor:string;startedAt:string;pages:unknown[];nextCursor?:string;finishedAt?:string}={mode:apply?'private-projection-recovery':'read-only-inventory',actor:options['--actor'],startedAt:new Date().toISOString(),pages:[]};
// Reserve optional evidence output before any mutation. Do not overwrite a previous run.
const file=options['--report']?await open(options['--report'],'wx',0o600):undefined;
let cursor:string|undefined;
try{
 for(let page=0;page<pages;page++){
  const response=await fetch(url.toString().replace(/\/$/,'')+'/api/sources/'+(apply?'recover-history':'historical-inventory'),{method:'POST',headers,body:JSON.stringify({limit,...(cursor?{cursor}:{}),...(restart&&page===0?{restart:true}:{})}),signal:AbortSignal.timeout(60000)});
  if(!response.ok)throw new Error('Historical '+(apply?'recovery':'inventory')+' stopped with HTTP '+response.status+'. No scientific action was submitted. A stale inventory requires an explicit --restart.');
  const value=await response.json() as {items?:Array<{kind:string;coverage:string;identity:string;source:{contentHash:string}}>;imported?:number;retained?:number;coverage:string;gaps?:string[];nextCursor?:string;sourceSetHash?:string};
  // No private prompt wording or authentication data in operator output.
  const summary={page:page+1,coverage:value.coverage,...(apply?{imported:value.imported,retained:value.retained}:{items:value.items?.map(item=>({kind:item.kind,identity:item.identity,coverage:item.coverage,contentHash:item.source.contentHash})),sourceSetHash:value.sourceSetHash,gaps:value.gaps})};
  report.pages.push(summary);process.stdout.write(JSON.stringify(summary)+'\n');cursor=value.nextCursor;if(!cursor)break;
 }
 if(cursor)report.nextCursor=cursor;
}finally{
 report.finishedAt=new Date().toISOString();if(file){try{await file.writeFile(JSON.stringify(report,null,2)+'\n');await file.sync();}finally{await file.close();}}
}
