import type {ReactNode} from 'react'
/** These literal ids are checked against the shared manifest at build time. */
export const journeyBoards=['gc-attach','gc-integrate','gc-identify','gc-compare','gc-analysis-select','gc-analysis-integrate-compare','gc-analysis-publish','gc-analysis-standard','gc-analysis-collection','gc-analysis-integrate','gc-analysis-matches','gc-analysis-comparison','gc-analysis-report','objective','sequence-library','dna-alignment','oligo-comparison','sequence-regions','primer-design','sequence-specificity','oligo-intake','material-acquisition','labware-creation','formulation-preparation','local-record-creation','local-equipment-creation','add-source','protocol-workbench','protocol-handoff','paper-intake'] as const
export type JourneyBoardId=typeof journeyBoards[number]
export function JourneyBoard({id,children}:{id:JourneyBoardId;children:ReactNode}){return <section data-journey-board={id} tabIndex={-1}>{children}</section>}
