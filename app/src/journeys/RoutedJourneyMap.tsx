import {useInRouterContext} from 'react-router-dom'
import {JourneyMap} from './JourneyMap'
import {useJourneyPosition} from './useJourneyPosition'
import type {ComponentProps} from 'react'
type Props=Omit<ComponentProps<typeof JourneyMap>,'viewedStepId'|'onView'>
export function RoutedJourneyMap(props:Props){
  return useInRouterContext()?<Connected {...props}/>:<JourneyMap {...props}/>
}
function Connected(props:Props){return <JourneyMap {...props} {...useJourneyPosition(props.model.id)}/>}
