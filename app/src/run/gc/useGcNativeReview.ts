import {useEffect} from 'react'
import type {WorkstateProposalFlow} from '../../shared/ai/useWorkstateProposalFlow'
type Review={draftId:string;revision:number;reviewHash:string}
/** Generic proposals arrive through the controller's review identity. Reopening
 * that native draft is a read; it neither recompiles nor accepts the proposal. */
export function useGcNativeReview(flow:Pick<WorkstateProposalFlow,'restoreNativeDraft'|'invalidateWorkstate'>,review:Review|undefined,onError:(message:string)=>void,owned=true){
 const {restoreNativeDraft,invalidateWorkstate}=flow
 useEffect(()=>{
  if(!owned)return
  let active=true
  invalidateWorkstate()
  if(review)void restoreNativeDraft(review.draftId).catch(error=>{if(active)onError((error as Error).message)})
  return()=>{active=false}
 },[review?.draftId,review?.revision,review?.reviewHash,restoreNativeDraft,invalidateWorkstate,onError,owned])
}
