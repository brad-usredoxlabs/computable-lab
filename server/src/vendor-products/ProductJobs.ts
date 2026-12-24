import { randomUUID } from 'node:crypto';

interface Job {
  actor: string;
  key: string;
  stage: string;
  started: number;
  finished?: number;
  result?: unknown;
  error?: string;
}

// Short-lived transport only. The task, evidence and compiled review still
// belong to the native services. Never accept a draft from a background job.
export class ProductJobs {
  constructor(private onChange?:(id:string,job:Readonly<Job>)=>void){}
  private publish(id:string,job:Job){
    try{this.onChange?.(id,job)}catch{console.warn('Product job history update unavailable')}
  }
  private readonly jobs = new Map<string, Job>();

  start(actor:string,key:string,work:(stage:(value:string)=>void,id:string)=>Promise<unknown>) {
    const running = [...this.jobs].filter(([,job])=>job.actor===actor && !job.finished);
    const existing = running.find(([,job])=>job.key===key);
    if(existing) return existing[0];
    if(running.length>=3 || this.jobs.size>=128) throw new Error('Intake is busy. Wait for a download to finish and try again.');
    const id=randomUUID();
    const job:Job={actor,key,stage:'Queued',started:Date.now()};
    this.jobs.set(id,job);this.publish(id,job);
    void Promise.resolve().then(()=>work(stage=>{job.stage=stage;this.publish(id,job)},id)).then(
      result=>{job.result=result},
      error=>{job.error=error instanceof Error?error.message:'Product intake failed'}
    ).finally(()=>{
      job.finished=Date.now();this.publish(id,job);
      setTimeout(()=>this.jobs.delete(id),20*60_000).unref();
    });
    return id;
  }

  status(actor:string,id:string){
    const job=this.jobs.get(id);
    if(!job || job.actor!==actor)return null;
    if(job.finished)return job.error!==undefined?{status:'failed',error:job.error}:{status:'ready',result:job.result};
    return {status:'running',stage:job.stage,elapsed:Math.floor((Date.now()-job.started)/1000)};
  }
}
