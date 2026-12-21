import {useSyncExternalStore} from 'react'
import {getCurrentUserId} from '../api/base'
import {dismissJob,productNotices,subscribeJobs} from '../api/productJobs'

export function ProductJobNotice(){
  const jobs=useSyncExternalStore(subscribeJobs,productNotices)
  return <>{jobs.filter(job=>job.user===getCurrentUserId()&&job.route!==location.pathname+location.search).map(job=>
    <div className="cl-task-header" key={job.key}>
      <span>{job.message}</span>
      <a href={job.route}>Return to product intake</a>
      {job.done&&<button type="button" onClick={()=>dismissJob(job.key)}>Dismiss</button>}
    </div>)}</>
}
