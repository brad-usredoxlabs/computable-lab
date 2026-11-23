import type {ReactNode} from 'react'
/** These literal ids are checked against the shared manifest at build time. */
export const journeyBoards=['gc-attach','gc-integrate','gc-identify','gc-compare','objective','dna-alignment','oligo-comparison','sequence-regions','primer-design','sequence-specificity','oligo-intake'] as const
export type JourneyBoardId=typeof journeyBoards[number]
export function JourneyBoard({id,children}:{id:JourneyBoardId;children:ReactNode}){return <section data-journey-board={id} tabIndex={-1}>{children}</section>}
