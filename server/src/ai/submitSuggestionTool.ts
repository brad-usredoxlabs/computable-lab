/**
 * submit_suggestion — the agent's structured output tool (#8).
 *
 * Instead of emitting free-text JSON in a markdown fence (parsed by regex —
 * fragile, and ungrounded), the agent finalizes by CALLING this tool. The
 * model API guarantees the arguments match the schema, so malformed
 * suggestions are impossible by construction. Material references are
 * CURIE-typed: each is either an existing CURIE (from the resolve tool) or a
 * `{mint:{label,domain}}` request — never a bare free-text name.
 *
 * The orchestrator intercepts a call to this tool as the terminal turn and maps
 * the arguments to an AgentResult (see parseSubmitSuggestionArgs).
 */

import { gateEquipmentPlacementEvents, preferNamedEquipment } from './equipmentPlacementGate.js';
import type {
  AgentResult,
  AgentClarification,
  AgentClarificationOption,
  AgentClarificationRequest,
  AgentLabwareAddition,
  AgentLabwareRequirement,
  AgentAlsoPlace,
  AgentRecordCreation,
  AgentRecordCreationKind,
  AgentEquipmentRequirement,
  GroundedMaterial,
  OntologyRefProposal,
  PlateEventProposal,
  ToolDefinition,
} from './types.js';
import {
  clarificationRequestFromLegacy,
  legacyClarificationFromRequests,
  parseClarificationRequests,
} from './clarifications.js';
import { defaultScientistIntentVocabulary } from '../compiler/scientistIntent/vocabulary.js';

/**
 * SHORTHAND-COMP-2 (PB-CH-4b pattern): the closed scientist-intent vocabulary
 * + per-verb args, GENERATED from the vocabulary YAML (vocabulary.contractBlock
 * — verbsFrozen + declared arg contracts). The model cannot guess a menu it was
 * never shown; the disclosure IS the data the Ajv gate enforces, so the menu
 * and the membership check cannot drift. Never a hand-written verb list.
 */
const SHORTHAND_CONTRACT_BLOCK = defaultScientistIntentVocabulary().contractBlock();

export const SUBMIT_SUGGESTION_TOOL_NAME = 'submit_suggestion';
export const COMPILE_EVENT_GRAPH_DRAFT_TOOL_NAME = 'compile_event_graph_draft';

/**
 * System-prompt guidance directing the agent to resolve nouns first and
 * finalize via the structured output tool. Appended to the agent's system
 * message on tool-bearing turns.
 */
export const SUBMIT_SUGGESTION_INSTRUCTION = [
  'FINALIZING YOUR ANSWER:',
  "- Ground every material/reagent/noun before referencing it. A {curie} is legitimate ONLY when it came from the `resolve` tool or appears in <resolved_context>. When `resolve` is available, call it first and use the top-ranked CURIE; when it is not (draft mode), NEVER recall, guess, or reconstruct a CURIE from memory.",
    '- For a named material you cannot ground to a resolved/known CURIE, GROUND IT with {mint:{label:<the user\'s exact words>,domain}} — it becomes a local proposed record, and the system then asks the user to confirm it. Do NOT guess a CURIE, and do NOT author the clarification yourself.',
    '- Finish by calling the `agent_intent` tool exactly once, choosing ONE intent from its menu (the drafting intent this surface supports, or "deck_layout" to switch the deck layout). Do NOT print JSON in your text reply.',
  "- In each event's `materials[]`, reference a material only as {curie} (from `resolve`) or {mint:{label,domain}} when no ontology term fits — never a bare free-text name. Use `role` for mixture semantics such as cells, buffer_component, or additive, `concentration` for component contributions such as 10% FBS, and `count` for absolute cell counts.",
  '- For requested labware, prefer `labwareRequirements[]` with a computable classCurie such as CL:96_well_plate, CL:384_well_plate, CL:96_deepwell_plate, CL:8_well_reservoir_horizontal, CL:12_well_reservoir_vertical, CL:single_well_reservoir_sbs, CL:16_well_reservoir_horizontal_384_pitch, CL:24_well_reservoir_vertical_384_pitch, or CL:tube_rack_15ml.',
  '- Do not ask which vendor/catalog/plate subtype for a generic request like "a 96-well plate". Emit a generic labwareRequirement and let the user refine it later.',
  '- Ask a labware clarification only when no baseline classCurie can be inferred at all.',
  '- Use `labwareAdditions[]` only when you have a concrete known labware record or definition id. Never invent LBW-* record ids.',
  '- If the context includes an active deck scope, do not propose labwareRequirements, labwareAdditions, deckSlot values, or lawn placements outside that scope. Ask for a layout-switch clarification instead.',
  '- MATERIALS ARE NEVER A CLARIFICATION YOU AUTHOR. Always DRAFT the add_material event and {mint} any material you cannot ground. Do NOT emit material clarificationRequests, do NOT invent their options (CURIEs/formulation ids/mint-pseudo-ids), and do NOT return events:[] for an add-materials request — the system confirms each minted material with the user via a live search.',
  '- Reserve `clarificationRequests[]` for genuinely non-material ambiguities you truly cannot draft past (and never to confirm a quantity/concentration the user already stated).',
  '- Do not ask the user to choose aliquots, vials, inventory sources, lots, or physical instances unless the user explicitly asked for a specific physical source. Draft concept/formulation additions first; inventory binding is a later refinement.',
  '- Never combine unrelated questions into one multiple-choice clarification. For example, concentration ambiguity and well-range ambiguity must be separate clarificationRequests.',
].join('\n');

const GROUNDED_REF_SCHEMA = {
  oneOf: [
    {
      type: 'object',
      required: ['mint'],
      additionalProperties: false,
      properties: {
        mint: {
          type: 'object',
          description: 'DEFAULT in draft mode: mint a local material from the user\'s own words. label is the user\'s phrasing verbatim (e.g. "CHO cells").',
          required: ['label'],
          additionalProperties: false,
          properties: {
            label: { type: 'string' },
            domain: { type: 'string', description: 'cell_line | chemical | media | reagent | organism | sample | other' },
          },
        },
      },
    },
    {
      type: 'object',
      required: ['curie'],
      additionalProperties: false,
      properties: {
        curie: { type: 'string', description: 'ONLY a CURIE that appeared in <resolved_context> or was returned by resolve this session (e.g. "CHEBI:5001", "local:MAT-..."). NEVER a CURIE recalled from memory — mint instead.' },
      },
    },
  ],
};

/**
 * The OpenAI tool definition the orchestrator appends to the model's tools.
 */
export const SUBMIT_SUGGESTION_TOOL_DEF: ToolDefinition = {
  type: 'function',
  function: {
    name: SUBMIT_SUGGESTION_TOOL_NAME,
    description:
      'Finalize your answer. Call this exactly once when you are ready to propose events (or ask for clarification). ' +
      'Every material you reference MUST be grounded in the event\'s materials[]. In this draft mode the resolve tool is ' +
      'NOT available, so the default grounding is {mint:{label,domain}} using the user\'s OWN WORDS as the label — minting a ' +
      'named material (e.g. {mint:{label:"CHO cells",domain:"cell_line"}}) is the correct, expected action, not "inventing" it. ' +
      'Use {curie} ONLY for a CURIE that appears verbatim in <resolved_context> or that resolve returned this session. ' +
      'NEVER write an ontology id (CHEBI:/EFO:/NCBITaxon:/…) recalled from memory — that is a hallucination. When unsure which ' +
      'specific record the user means, {mint} it with their words and let the system ask — do NOT author the clarification or invent its options.',
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {
        events: {
          type: 'array',
          description: 'Proposed events to preview in the editor.',
          items: {
            type: 'object',
            required: ['verb'],
            properties: {
              eventId: { type: 'string' },
              event_type: { type: 'string' },
              verb: { type: 'string' },
              vocabPackId: { type: 'string' },
              details: {
                type: 'object',
                additionalProperties: true,
                description:
                  'Verb-specific parameters. Well-targeted verbs (add_material, transfer, mix, …) MUST include ' +
                  'labwareId (an existing editor labware id) and wells (e.g. ["A1","B2"]). Use structured ' +
                  'quantities: volume {value,unit}, concentration {value,unit}.',
                properties: {
                  labwareId: { type: 'string', description: 'Target labware id from the editor context.' },
                  wells: { type: 'array', items: { type: 'string' }, description: 'Target wells, e.g. ["A1"].' },
                  material_ref: {
                    type: 'object',
                    additionalProperties: true,
                    description:
                      'Display reference mirroring the grounded materials[] entry. For a minted material use the user\'s ' +
                      'wording, e.g. {"kind":"local","label":"CHO cells"}; only use {"kind":"ontology","id":"CHEBI:5001",…} ' +
                      'when that exact CURIE came from <resolved_context>. ALWAYS include the human-readable label, and never ' +
                      'put an ontology id recalled from memory here.',
                  },
                },
              },
              materials: {
                type: 'array',
                description: 'Grounded material references for this event. Prefer {mint:{label,domain}} with the user\'s wording; use {curie} only for a CURIE present in <resolved_context>.',
                items: {
                  type: 'object',
                  required: ['ref'],
                  additionalProperties: false,
                  properties: {
                    slot: { type: 'string', description: 'e.g. "source", "target", "reagent".' },
                    role: { type: 'string', description: 'Composition role, e.g. cells, buffer_component, additive, solute, solvent, other.' },
                    count: { type: 'number', description: 'Absolute material count when the user specifies one, e.g. 10000 cells.' },
                    volume: {
                      type: 'object',
                      additionalProperties: false,
                      required: ['value', 'unit'],
                      description: 'Amount to add when the user specified a VOLUME (e.g. "200 µL"). Use this for media/reagent/solvent additions — do NOT file a volume as `count`.',
                      properties: {
                        value: { type: 'number' },
                        unit: { type: 'string', description: 'e.g. uL, mL, L.' },
                      },
                    },
                    concentration: {
                      type: 'object',
                      additionalProperties: false,
                      required: ['value', 'unit'],
                      properties: {
                        value: { type: 'number' },
                        unit: { type: 'string' },
                        basis: { type: 'string' },
                      },
                    },
                    ref: GROUNDED_REF_SCHEMA,
                  },
                },
              },
              t_offset: { type: 'string' },
              notes: { type: 'string' },
            },
          },
        },
        notes: { type: 'array', items: { type: 'string' } },
        unresolvedRefs: {
          type: 'array',
          items: { type: 'object', additionalProperties: true },
        },
        clarification: {
          type: 'object',
          required: ['prompt', 'entityType', 'options'],
          properties: {
            prompt: { type: 'string' },
            entityType: { type: 'string' },
            options: {
              type: 'array',
              items: {
                type: 'object',
                required: ['id', 'label'],
                properties: {
                  id: { type: 'string' },
                  label: { type: 'string' },
                  snippet: { type: 'string' },
                  source: { type: 'string' },
                  score: { type: 'number' },
                  ref: { type: 'object', additionalProperties: true },
                },
              },
            },
          },
        },
        clarificationRequests: {
          type: 'array',
          description: 'Atomic follow-up questions for ambiguous materials, labware, equipment, concentrations, or wells — including a named material/cell line/reagent/instrument you cannot confidently ground. Use one request per ambiguity. Use menuProvider /m for named material/ontology choices, /l for labware choices, and /e for equipment (instruments): ask with /e whenever the user names an instrument you cannot resolve to a record — the app searches your laboratory records AND the web, so the user picks a REAL instrument instead of you inventing one. Any options you list must be candidates taken from the provided context (a recordId you were given) — never invent an option id, and never offer an entity you made up; if you have no grounded candidate, omit options and let the app search. Do not ask for aliquots, vials, inventory sources, lots, or physical instances unless the user explicitly requested a physical source.',
          items: {
            type: 'object',
            required: ['id', 'kind', 'prompt'],
            properties: {
              id: { type: 'string' },
              kind: { type: 'string', enum: ['material', 'aliquot', 'labware', 'vendor-product', 'ontology', 'parameter', 'well-selection', 'sequence', 'general'] },
              prompt: { type: 'string' },
              entityType: { type: 'string' },
              menuProvider: { type: 'string', enum: ['/m', '/l', '/e', 'choice'] },
              query: { type: 'string' },
              roleId: { type: 'string' },
              slot: { type: 'string' },
              snippet: { type: 'string' },
              allowCreateLocal: { type: 'boolean' },
              sourceSpan: {
                type: 'object',
                properties: {
                  start: { type: 'number' },
                  end: { type: 'number' },
                },
              },
              options: {
                type: 'array',
                items: {
                  type: 'object',
                  required: ['id', 'label'],
                  properties: {
                    id: { type: 'string' },
                    label: { type: 'string' },
                    snippet: { type: 'string' },
                    source: { type: 'string' },
                    score: { type: 'number' },
                    ref: { type: 'object', additionalProperties: true },
                  },
                },
              },
            },
          },
        },
        labwareRequirements: {
          type: 'array',
          description: 'Generic or constrained labware requirements. Use this for natural-language labware such as "a 96-well plate" rather than inventing a recordId.',
          items: {
            type: 'object',
            required: ['classCurie'],
            properties: {
              classCurie: {
                type: 'string',
                description: 'Computable labware class CURIE, e.g. CL:96_well_plate, CL:384_well_plate, CL:1536_well_plate, CL:8_well_reservoir_horizontal, CL:12_well_reservoir_vertical, CL:tube_rack_15ml.',
              },
              handle: { type: 'string', description: 'Optional user-visible instance handle, e.g. plate1 or res1.' },
              reason: { type: 'string' },
              deckSlot: { type: 'string', description: 'Optional deck slot, e.g. B2.' },
              constraints: { type: 'array', items: { type: 'string' }, description: 'Optional trait constraints such as CL:black, CL:low_binding, CL:flat_bottom.' },
              specificity: { type: 'string', enum: ['generic', 'constrained', 'concrete'] },
              tubeVolumeClass: { type: 'string', enum: ['1.5ml', '2ml', '5ml', '15ml', '50ml'] },
              rows: { type: 'number' },
              columns: { type: 'number' },
            },
          },
        },
        equipmentRequirements: {
          type: 'array',
          description:
            'Bench EQUIPMENT to place on the bench (water bath, heat block, heater-shaker, orbital shaker, rocker, vortex, qPCR machine, plate reader). Equipment is NOT labware: it has no wells and no addressing, and it is never placed in a deck slot — say that plainly instead of refusing in prose. '
            + 'Records-first: if the lab already owns it, use `recordId` (an EQP- id from the provided context) and warn if the user asks to create something that already exists. '
            + 'Otherwise use `classCurie`, spelled `equipment:<kind>` for a generic kind (equipment:water_bath, equipment:heat_block, equipment:heater_shaker, equipment:orbital_shaker, equipment:rocker, equipment:vortex_mixer, equipment:qpcr, equipment:plate_reader) or an EQC- id for a specific evidenced model — never invent a CL: class CURIE (it is derived). '
            + '`settings` carries the values the equipment is set to, keyed by the class settingsDefinition (e.g. {"temperature_c":55} for a water bath, {"temperature_c":70,"rpm":300} for a heater-shaker); settings the user states belong here, and a later change of setting is its own event, not a rewrite of this one. '
            + 'Do not describe what the equipment accepts — acceptance is decided by the capability/seat data, not by the model. Never emit a seat relationship (seatOn/placedIn): the editor cannot render it yet.',
          items: {
            type: 'object',
            additionalProperties: false,
            properties: {
              classCurie: {
                type: 'string',
                description: 'Generic equipment kind as equipment:<kind>, or an EQC- equipment-class record id. Never a CL: CURIE.',
              },
              recordId: {
                type: 'string',
                description: 'An EQP- equipment record id when the lab already owns this equipment (records-first).',
              },
              handle: { type: 'string', description: 'Optional user-visible handle matching the user\'s words, e.g. "bath 55".' },
              reason: { type: 'string' },
              settings: {
                type: 'object',
                additionalProperties: true,
                description: 'Values this instance is set to, keyed by the class settingsDefinition (temperature_c, rpm, timer_s…).',
              },
              source: { type: 'string', description: 'Attribution: where this model came from (user description, Exa search, existing record).' },
            },
          },
        },
        records: {
          type: 'array',
          minItems: 1,
          description:
            'Records the lab does NOT have yet, which the user wants added — the AUTHORING act, for intent "create_record". This is not a placement: putting something you already have on the bench is equipmentRequirements / labwareRequirements inside the chosen drafting intent, and a record the lab already owns must be PLACED, not re-created. '
            + 'Nothing is written when you emit this: the user reviews the proposal and Accept creates the record, warning instead of duplicating if the lab turns out to have it. '
            + 'One entry per record, with `kind` naming what it is: "equipment" (an instrument — water bath, heater-shaker, incubator, plate reader), "material" (a reagent, chemical, cell line, medium) or "labware" (a plate, reservoir, tube, rack). '
            + 'NEVER downgrade a named product into a generic kind: if the user names a specific model you cannot resolve (e.g. "the lab\'s Benchmark Incu-Mixer MP4"), ask with an /e clarification, or state where the specification came from in `source` — classKind alone is only for a kind the user actually spoke generically ("add a water bath"). '
            + 'ALWAYS set `source` to the attribution: "user-description" for the user\'s own words, "exa:<url>" for a web-grounded specification, "record:<id>" when reusing a record you were given. An entry with no source is still recorded, but it is flagged as ungrounded for the user to fix. '
            + 'Do not claim facts no source stated: omit `settings`/`format` rather than guessing, and say what is unknown in `reason`.',
          items: {
            type: 'object',
            additionalProperties: false,
            required: ['kind', 'name'],
            properties: {
              kind: { type: 'string', enum: ['equipment', 'material', 'labware'] },
              name: { type: 'string', description: 'The name as the lab/user says it, e.g. "Benchmark Incu-Mixer MP4".' },
              handle: { type: 'string', description: 'Optional short handle used to refer to it in later turns.' },
              classKind: {
                type: 'string',
                description: 'equipment only: the generic kind as equipment:<kind> (equipment:water_bath, equipment:heater_shaker, …) — only when the user spoke generically. Never a CL: CURIE.',
              },
              classRecordId: {
                type: 'string',
                description: 'equipment only: an EQC- equipment-class record id when a matching class already exists locally (records-first).',
              },
              curie: {
                type: 'string',
                description: 'material only: an ontology id (CHEBI:/CL:/NCBITaxon:…) when the material IS that known entity, and it appeared in <resolved_context>.',
              },
              domain: {
                type: 'string',
                enum: ['chemical', 'cell_line', 'organism', 'reagent', 'other'],
                description: 'material only: what kind of material this is.',
              },
              labwareType: {
                type: 'string',
                enum: ['plate', 'deepwell', 'reservoir', 'tube', 'tiprack', 'rack'],
                description: 'labware only: the vessel type.',
              },
              format: {
                type: 'object',
                additionalProperties: false,
                description: 'labware only: the well layout when it is known (e.g. 96 = 8 rows x 12 cols).',
                properties: {
                  rows: { type: 'number' },
                  cols: { type: 'number' },
                  wellCount: { type: 'number' },
                },
              },
              settings: {
                type: 'object',
                additionalProperties: true,
                description: 'equipment only: values stated by the source, keyed by the class settingsDefinition (temperature_c, rpm, …). Omit what was not stated.',
              },
              source: { type: 'string', description: 'Attribution: "user-description" | "exa:<url>" | "record:<id>".' },
              reason: { type: 'string', description: 'Why this is being added, and what remains unknown/for the user to confirm.' },
            },
          },
        },
        alsoPlace: {
          type: 'object',
          additionalProperties: false,
          description:
            'intent "create_record" only, and only for equipment or labware (a material has no bench position): put the record you just created on the bench in this same turn. Creating and placing are two decisions — leaving this out means the record is created and NOT placed.',
          properties: {
            surface: { type: 'string', enum: ['lawn', 'slot'] },
            slotId: { type: 'string', description: 'Required when surface is "slot" (e.g. B2).' },
          },
        },
        labwareAdditions: {
          type: 'array',
          items: {
            type: 'object',
            required: ['recordId'],
            properties: {
              recordId: { type: 'string' },
              reason: { type: 'string' },
              deckSlot: { type: 'string', description: 'Optional deck slot for the new labware, e.g. B2.' },
            },
          },
        },
      },
    },
  },
};
export const COMPILE_EVENT_GRAPH_DRAFT_TOOL_DEF: ToolDefinition = {
  ...SUBMIT_SUGGESTION_TOOL_DEF,
  function: {
    ...SUBMIT_SUGGESTION_TOOL_DEF.function,
    name: COMPILE_EVENT_GRAPH_DRAFT_TOOL_NAME,
    description:
      'Compile an AI-proposed draft event graph through the server compiler and return ghostable events or clarification gaps. Every material reference MUST be grounded as {curie} or {mint:{label,domain}}.',
  },
};

/** The draft tool's event-graph arg fields, reused verbatim inside agent_intent's
 *  event_graph branch so the model fills the same schema it does today. */
const DRAFT_ARGS_PROPERTIES: Record<string, unknown> = (
  COMPILE_EVENT_GRAPH_DRAFT_TOOL_DEF.function.parameters as {
    properties?: Record<string, unknown>;
  }
).properties ?? {};

/**
 * agent_intent — the single forced emission tool in draft mode.
 *
 * The model MUST call exactly this one tool each turn, and inside it pick ONE
 * intent from a small constrained menu (never a free prose answer):
 *   - `event_graph`: draft events onto the current deck (existing draft args).
 *   - `deck_layout`: switch the run deck platform/variant (e.g. to the freeform
 *     bench). No event drafting — the client applies the change to the editor.
 *   - `protocol_edit`: propose declarative edits to the ATTACHED protocol via
 *     the `ops` envelope (PROTO-AI-2 schema). The server validates the payload
 *     against the REGISTERED schema and emits the proposal; it runs nothing
 *     else — propose, never write (PROTO-AI-7).
 *
 * Keeping a single forced tool (tool_choice) preserves the hard constraint that
 * the model emits structured output every turn, while widening the menu beyond
 * the lone draft tool.
 */
export const AGENT_INTENT_TOOL_NAME = 'agent_intent';

export const AGENT_INTENT_TOOL_DEF: ToolDefinition = {
  type: 'function',
  function: {
    name: AGENT_INTENT_TOOL_NAME,
    description:
      'Emit EXACTLY ONE declarative agent intent for this turn. Choose `event_graph` to compile a draft event graph onto the current deck, `deck_layout` to switch the deck layout (platform/variant — e.g. variant `manual_freeform` is the freeform bench / "Manual Bench"), `protocol_edit` to propose declarative edits to the ATTACHED protocol (an `ops` envelope — nothing is written until the user accepts the proposal), `workspace_action` to propose a workspace action (focus the investigation on a target, or open a registered surface — the server compiles your terms into real refs and writes nothing), `compose_workstate` to propose the workspace TABS to open (a workstate envelope — the server compiles it into a proposal card that only becomes actionable after the user reviews it; it writes nothing), or `compose_analysis` to propose opening/creating an ANALYSIS against a method the lab already has (an analysis envelope — the server COMPILES this into a review card; it creates at most a QUEUED run record on Accept; it NEVER executes and NEVER promotes), or `compose_receiving` to record that a physical thing ENTERED LAB CUSTODY (a receiving attestation envelope — retrospective is legitimate: "the Sigma bottle that arrived last week, lot 09231"; the server COMPILES this into a review card; Accept writes the immutable receipt AND the material-instance it brought into custody; it NEVER invents an arrival date, a receiver, or a duplicate arrival), or `compose_execute_chain` to record that you MADE something in the lab and split it (an execute-chain attestation envelope — "I made 1 mL, split into 10 100-uL aliquots, used one today, put 9 at -20"; the server COMPILES this into ONE review card covering the preparation, the prepared material, every aliquot, and what happened to each; Accept writes the whole chain as ONE reviewed act; it NEVER invents an occurrence time, an attestor, or a storage condition, and a time you did not state stays UNKNOWN on the card). Fill only the fields that belong to the intent you chose; never mix intents.',
    parameters: {
      type: 'object',
      additionalProperties: false,
      required: ['intent'],
      properties: {
        eventEdit: {
          type:'object', description:'event_edit only. Propose changing already saved plan events. Target an event ID, event #N, last event or last incubation. Include units in value.',
          additionalProperties:false,required:['operation'],
          properties:{operation:{type:'string',enum:['delete','update','undo_batch']},target:{type:'string'},field:{type:'string',enum:['duration','temperature','volume','notes']},value:{type:'string'}},
        },
        intent: {
          type: 'string',
          enum: ['event_graph', 'deck_layout', 'create_record', 'event_edit', 'protocol_edit', 'workspace_action', 'run_execution', 'gc_review', 'protocol_method', 'compose_workstate', 'compose_analysis', 'query_workstate_history', 'event_shorthand', 'compose_record_draft', 'compose_receiving', 'compose_execute_chain', 'answer'],
          description:
            'event_graph: compile a draft event graph (ghostable events / clarification gaps). deck_layout: change the run deck layout — set platformId/variantId and leave the event fields empty. protocol_edit: propose edits to the attached protocol via `ops` — cite only stepIds/roleIds from the ATTACHED PROTOCOL block; the server validates the envelope and PROPOSES it (it writes nothing). workspace_action: propose a workspace action (focus | open-surface) via the `action` envelope — VERBS AND TERMS ONLY; the server resolves your terms through the lab spine + surface registry and REJECTS invented ids (it writes nothing). compose_workstate: propose the workspace tabs to open via the `workstate` envelope (operation + tabs {surface, target:{term|recordId}} + optional activeTab) — VERBS AND TERMS ONLY; the server compiles it into a review card the user must accept, and writes nothing. compose_analysis: propose opening an analysis run, or a new QUEUED run against an analysis method the lab already has, via the `analysis` envelope (operation + target {revision|run} + optional newRun/focus/open) — VERBS AND TERMS ONLY; the server compiles it into a review card the user must accept; Accept creates at most a QUEUED run record, and it NEVER executes and NEVER promotes. query_workstate_history: ask the server for the user\'s stored WORKSTATE HISTORY of a run/study/record — VERBS AND TERMS ONLY via `ledgerQuery` ({term} or {recordId}); the SERVER supplies the time anchor from its own audit clock and answers honestly, including "no workstate history exists for that time". event_shorthand: draft events onto the deck by writing a SCIENTIST-INTENT YAML document in `shorthand` (SHORTHAND-CHAT) — high-level verbs with natural-language noun labels ONLY; the deterministic compiler expands it into the event graph, so you NEVER write events, wells grids, labware ids, or deck slots yourself. compose_record_draft: propose a NEW record for human review via the `recordDraft` envelope (operation \"compose-record\" + `kind` + `fields` — fields the target schema declares ONLY, e.g. title/materialType for a training-material) — the server COMPILES this into a review card via POST /api/drafts/compile: it resolves the kind through the schema corpus, DERIVES the record id from the declared pattern of that schema (never supply an id), validates the fields against the target schema, and NOTHING is written until the user accepts; Accept creates exactly ONE governed DRAFT record. answer: respond to a direct question with a short `text` — cite only surface facts from the injected context; never invent ids. You never supply a timestamp and never invent an id.',
        },
        gcReview: {type:'object',description:'gc_review only. Modify the active conversation-owned GC review through native compilation. First open gc-review for standard integration/naming or gc-analysis for sample comparison/quantities with compose_workstate for the current run. Once that interaction is active, propose {operation:attach-gc-package|use-gc-package|integrate-gc|assign-gc-peak|identify-gc-standard|finish-gc-review,runId,...}. Attachment uses configured deviceId/directoryKey, saved methodId and optional sourceDocuments [{deviceId,path,role}]. Integration uses measurementId and parameterChanges (only changed keys; the native owner merges the current working parameters) or complete declared parameters. Peak naming uses measurementId, analysisRunId, measured peak number, compoundRef:{kind:ontology,id,namespace,label},rtWindowMin. Formatting existing labels uses identify-gc-standard with methodId,measurementId,analysisRunId,libraryId,referenceRevision (the supplied library revision), and root labelFormat:structure-name-without-methyl; omit mapping and repeated assignments. Existing identities and scientific states are preserved. Bulk naming uses identify-gc-standard with methodId,measurementId,analysisRunId,libraryId and mapping:{order,libraryRevision,peakArtifactId,peakArtifactRevision,firstPeak,firstComponent,count,instruction,unavailableBeforeFirst?,labelFormat?}; use the native formProposal.propertySchemas types. labelFormat:structure-name-without-methyl generates labels such as C6:0 caproate while preserving compound IDs; instruction records only the mapping assumption. Copy exact tokens from nativeInteraction.referenceTable and measuredPeaks. Only use order when the scientist explicitly instructs it. The compiler expands the rule; all names remain provisional. Completion uses measurementId,analysisRunId and an explanation for remaining unassigned peaks. In gc-analysis propose compare-gc (relative profile), calibrate-gc (actual lot/certificate/vial facts), quantify-gc (successful calibration plus explicit sample factors/range), or finish-gc-analysis. Comparison includes standardMeasurementId,standardRunId,sampleMeasurementId,sampleRunId,matches[{standardPeak,samplePeak,compoundRef,nominalFraction,rtWindowMin}],attestations and unassignedReason. Never convert unknown dilution or a manual example into a preparation fact. Use only saved or measured identities supplied in GC context. Review never runs the engine; the scientist separately runs an accepted integration. No invented peak identities, biological context, calibration or success.'},
        runExecution: {type:'object',description:'run_execution only. Native reviewed execution intent: {operation:start-execution|record-outcome|complete-execution|pause-execution|resume-execution|fail-execution|prepare-improvement,runId,commandId,observedAt?,attemptId?,eventId?,state:running|completed|skipped,actualDetails?,severity:minor|significant|major,reason?,methodId?,title?,omitSkipped?,newAttempt?,backendExecutionRunId?}. Use only supplied saved plan/attempt/event identities. Actual scientific values and observation times require scientist confirmation. A completed backend or attached file does not establish scientific completion. Native Review/Accept is mandatory. No hardware is dispatched by this proposal.'},
        protocolMethod: {
          type:'object',additionalProperties:true,
          description:'protocol_method only. Native reviewed method intent. publish-method: {operation:"publish-method",runId,sourceId,sourceRevisionRef?,title,rationale,roleAssignments:[{category:"labware"|"materials"|"instruments",sourceId,roleId,description?}],parameterBindings?:[{stepId,eventId,path,parameter}]}. instantiate-method: {operation:"instantiate-method",runId,methodId,methodRevisionRef?,bindings:{labware:[{roleId,labwareId}],materials:[{roleId,materialRef}],instruments:[{roleId,instrumentRef}]},parameters:{name:value}}. Use only identities supplied in context. Source/run method pins can be resolved by the compiler. Never copy a plate, stock lot, actual time or result into a reusable recipe. Attachment is a separate compose_workstate review. The server compiles this intent onto native review; no publication, plan mutation or execution occurs until Accept.'
        },
        platformId: {
          type: 'string',
          description: 'deck_layout only: target deck platform id (omit to keep the current platform).',
        },
        text: {
          type: 'string',
          minLength: 1,
          maxLength: 800,
          description: 'For answer or event_shorthand: the model\'s direct response to a question. Cite only facts from the injected surface context; never invent identifiers or references.',
        },
        variantId: {
          type: 'string',
          description: 'deck_layout only: target deck variant id, e.g. "manual_freeform" (the freeform bench / Manual Bench).',
        },
        protocolId: {
          type: 'string',
          description: 'protocol_edit only (optional): target protocol record id (e.g. "PRT-000123"). Omit when the proposal rides the attached-protocol scope — the scope already binds the target.',
        },
        ops: {
          type: 'array',
          minItems: 1,
          description:
            'protocol_edit only: the ordered edit operations against the attached protocol. The server validates this against the registered protocol-edit-op schema; an invalid op is rejected back to you, never applied. Cite ONLY stepIds/roleIds shown in the ATTACHED PROTOCOL block.',
          items: {
            type: 'object',
            required: ['op'],
            properties: {
              op: {
                type: 'string',
                enum: [
                  'step_update',
                  'step_insert',
                  'step_delete',
                  'step_move',
                  'step_replace',
                  'labware_add',
                  'labware_update',
                  'labware_delete',
                  'equipment_add',
                  'equipment_update',
                  'equipment_delete',
                ],
              },
              replacement: { type: 'object', additionalProperties: true, description: 'step_replace: complete replacement step preserving the existing stepId; native schema validation remains authoritative.' },
              stepId: { type: 'string', description: 'step_update / step_delete: existing step id (^[a-z][a-z0-9-]*$).' },
              afterStepId: { type: 'string', description: 'step_insert: anchor — insert after this existing step (exactly one of afterStepId/beforeStepId).' },
              beforeStepId: { type: 'string', description: 'step_insert: anchor — insert before this existing step.' },
              roleId: { type: 'string', description: 'labware_* / equipment_*: declared role id (^[a-z0-9][a-z0-9_-]*$).' },
              label: { type: 'string', description: 'step_update: replacement label; step_insert: label of the new step.' },
              description: { type: 'string', description: 'Replacement/added plain-text description (rich text is derived at apply time, never proposed).' },
              notes: { type: 'string', description: 'step_update: replacement operator notes.' },
              kind: { type: 'string', enum: ['add_material', 'transfer', 'mix', 'wash', 'incubate', 'read', 'harvest', 'other'], description: 'step kind — only the base ProtocolStep kinds.' },
              settings: {
                type: 'array',
                items: { type: 'object', additionalProperties: true },
                description: 'step_update: replacement step settings — ALWAYS the array form (Setting objects), even for kind read.',
              },
              expectedLabwareKinds: { type: 'array', items: { type: 'string' }, description: 'labware_add/update: compatible labware DESIGN record ids.' },
              allowedInstrumentIds: { type: 'array', items: { type: 'string' }, description: 'equipment_add/update: allowable instrument DESIGN record ids.' },
            },
          },
        },
        events: DRAFT_ARGS_PROPERTIES['events'],
        notes: DRAFT_ARGS_PROPERTIES['notes'],
        unresolvedRefs: DRAFT_ARGS_PROPERTIES['unresolvedRefs'],
        clarification: DRAFT_ARGS_PROPERTIES['clarification'],
        clarificationRequests: DRAFT_ARGS_PROPERTIES['clarificationRequests'],
        labwareRequirements: DRAFT_ARGS_PROPERTIES['labwareRequirements'],
        equipmentRequirements: DRAFT_ARGS_PROPERTIES['equipmentRequirements'],
        records: DRAFT_ARGS_PROPERTIES['records'],
        alsoPlace: DRAFT_ARGS_PROPERTIES['alsoPlace'],
        labwareAdditions: DRAFT_ARGS_PROPERTIES['labwareAdditions'],
        action: {
          type: 'object',
          description:
            'workspace_action only: the agent-action envelope. VERBS AND TERMS ONLY — `action` is "focus" or "open-surface"; `target` is a protocol-step {kind,protocolId,stepId} or a record/ontology ref, or a TERM ({kind:"record", label:"the biologist words"}) for the server to resolve; `surface` names a registered surface for open-surface. THE SERVER resolves terms through the lab spine + surface registry and REJECTS invented ids; nothing is written.',
          additionalProperties: false,
          properties: {
            action: { type: 'string', enum: ['focus', 'open-surface'], description: 'The declared verb. Unknown verbs are rejected by the registered agent-action schema.' },
            target: {
              type: 'object',
              description: 'focus: what to retarget the investigation to. Prefer a TERM you are sure of ({kind:"record", label:"HepG2 cells"}) — the server resolves it. protocol-step targets must cite protocolId+stepId from the ATTACHED PROTOCOL block.',
              properties: {
                kind: { type: 'string', enum: ['protocol-step', 'record', 'ontology'] },
                protocolId: { type: 'string', description: 'protocol-step: an existing protocol record id.' },
                stepId: { type: 'string', description: 'protocol-step: an existing stepId in that protocol.' },
                id: { type: 'string', description: 'record/ontology: an existing record id or CURIE — the server verifies it; never invent one.' },
                type: { type: 'string', description: 'record: the record type (e.g. "material", "protocol").' },
                label: { type: 'string', description: 'The term, in the words the biologist used, for the server to resolve.' },
              },
            },
            view: {type:'string',description:'Optional registered view within this surface.'},
            surface: { type: 'string', description: 'open-surface: a registered surface id (e.g. "analysis", "run-design").' },
            contextNote: { type: 'string', description: 'A human-readable note. It never overrides the authoritative resolved label.' },
          },
        },
        workstate: {
          type: 'object',
          description:
            'compose_workstate only: the workstate proposal envelope (the workstate-intent schema shape). VERBS AND TERMS ONLY — `operation` is "compose-workstate"; `tabs` each carry a registered `surface` and a `target` that is either a TERM ({term:"the biologist words"}) or an explicit recordId ({recordId:"RUN-7"}); optional `activeTab` selects one proposed tab ({index} | {term} | {recordId}). A run tab may include protocol:{recordId} to select an attached protocol, or protocol:{savedReviewId,attach:true} to attach/select an accepted source-workbench procedure. Use only IDs supplied in context. The server resolves the immutable pin and compiles a review card via POST /api/drafts/compile. Nothing is written before Accept; accepting a protocol handoff may append its reviewed run reference, never execution events.',
          properties: {
            operation: { type: 'string', enum: ['compose-workstate'], description: 'The registered workstate verb.' },
            tabs: {
              type: 'array',
              minItems: 1,
              description: 'Proposed workspace tabs, in strip order.',
              items: {
                type: 'object',
                // PB-CH-6 fix1 F2: mirror of workstate-intent.schema.yaml
                // tabs.items — the compile envelope already requires both;
                // the menu was blind and the model emitted bare-surface tabs
                // the compiler honestly rejected (MALFORMED_ENVELOPE).
                required: ['surface', 'target'],
                properties: {
                  surface: { type: 'string', description: 'A registered surface id (e.g. "run-design", "analysis").' },
                  target: {
                    description: 'A TERM the server must resolve, OR an explicit recordId the server verifies — exactly one shape (schema oneOf). A surface name is never a target.',
                    oneOf: [
                      {
                        type: 'object',
                        additionalProperties: false,
                        required: ['term'],
                        properties: {
                          term: { type: 'string', description: 'The target in the biologist\u2019s words — the server resolves it.' },
                        },
                      },
                      {
                        type: 'object',
                        additionalProperties: false,
                        required: ['recordId'],
                        properties: {
                          recordId: { type: 'string', description: 'An existing record id — the server verifies it; never invent one.' },
                        },
                      },
                    ],
                  },
                  title: { type: 'string', description: 'Optional display title; the resolved record\u2019s authoritative label wins when absent.' },
                  protocol: { type: 'object', additionalProperties: false, description: 'Run tabs only: select an attached protocol, or attach/select the accepted procedure named by a saved source-workbench review. Never invent these IDs.', properties: { recordId: { type: 'string' }, savedReviewId: { type: 'string' }, attach: { type: 'boolean' } }, oneOf: [{ required: ['recordId'] }, { required: ['savedReviewId'] }] },
                },
              },
            },
            activeTab: {
              type: 'object',
              description: 'Which proposed tab is active: {index}, {term}, or {recordId}.',
              properties: {
                index: { type: 'integer', minimum: 0 },
                term: { type: 'string' },
                recordId: { type: 'string' },
              },
            },
          },
        },
        analysis: {
          type: 'object',
          description:
            'compose_analysis only: the analysis proposal envelope (the analysis-intent schema shape). VERBS AND TERMS ONLY — `operation` is "compose-analysis"; `target` is exactly one of {revision:{term|recordId}, newRun?} (open/create against a METHOD) or {run:{term|recordId}} (open an EXISTING run); optional `focus` (run|revision) picks the landing tab and `open.tabs` appends extra cross-page tabs. THE SERVER compiles this into a review card via POST /api/drafts/compile — terms are spine-resolved, recordIds store-verified, invented ids rejected — and the card only becomes actionable after the user accepts. Accept stages AT MOST one QUEUED analysis-run create; it NEVER executes a run and NEVER promotes an artifact. Nothing is written before Accept.',
          properties: {
            operation: { type: 'string', enum: ['compose-analysis'], description: 'The registered analysis verb.' },
            target: {
              type: 'object',
              description: 'Exactly one of: {revision, newRun?} or {run}.',
              properties: {
                revision: { type: 'object', description: 'The analysis method: {term:"the biologist words"} or {recordId:"ANREV-…"} — the server resolves/verifies it.', properties: { term: { type: 'string' }, recordId: { type: 'string' } } },
                run: { type: 'object', description: 'An existing analysis run to open: {term} or {recordId} — the server verifies it; never invent one.', properties: { term: { type: 'string' }, recordId: { type: 'string' } } },
                newRun: {
                  type: 'object',
                  description: 'Optional: stage ONE new QUEUED run against the resolved revision. The run id, revisionRef, status, and initiator are all server-derived.',
                  properties: {
                    title: { type: 'string', description: 'Display title for the queued run (optional; the resolved method label is the fallback).' },
                    parameters: { type: 'object', description: 'Parameter values for the run (per the revision parameterSchema).' },
                    inputs: { type: 'object', description: 'name → {term|recordId}; the server resolves each through the declared input kinds (data-reference / analysis-output-artifact) and REJECTS a wrong-kind input — never a silently skipped one.' },
                  },
                },
              },
            },
            focus: { type: 'string', enum: ['run', 'revision'], description: 'Which landing tab is active (default run). The server derives the tab id — never model-named.' },
            open: { type: 'object', description: 'Extra cross-page tabs appended after the landing tabs (same {surface, target:{term|recordId}} shape as compose_workstate tabs).', properties: { tabs: { type: 'array', items: { type: 'object', required: ['surface', 'target'], properties: { surface: { type: 'string' }, target: { oneOf: [ { type: 'object', additionalProperties: false, required: ['term'], properties: { term: { type: 'string' } } }, { type: 'object', additionalProperties: false, required: ['recordId'], properties: { recordId: { type: 'string' } } } ] }, title: { type: 'string' } } } } } },
          },
        },
        ledgerQuery: {
          type: 'object',
          description:
            'query_workstate_history only: the ledger query — VERBS AND TERMS ONLY. `term` (the biologist\'s words for the run/study/record) OR `recordId` (an existing record id the server verifies). NO timestamp: the SERVER supplies the time anchor from its own audit clock (policy query.anchor), and a model-proposed time or id is never trusted as an anchor or a link.',
          additionalProperties: false,
          properties: {
            term: { type: 'string', description: 'The subject in the biologist\'s words — the server resolves it through the spine.' },
            recordId: { type: 'string', description: 'An existing record id — the server verifies it; never invent one.' },
          },
        },
        shorthand: {
          type: 'string',
          description:
            'event_shorthand only (SHORTHAND-CHAT): the scientist-intent YAML document — a closed-vocabulary list of high-level biology verbs with natural-language noun labels and numeric parameters (top-level intentId + actions, optional unresolved). NEVER resolved record ids, deck slots, or low-level event primitives: the deterministic compiler owns the event-graph expansion. The server validates the document against the registered scientist-intent schema (Ajv) and compiles it; an invalid document is re-asked, never repaired for you.'
            + '\n\n'
            + 'The document shape the schema accepts (the verb is the VALUE of the `action` key):\n'
            + 'intentId: <short id>\n'
            + 'actions:\n'
            + '  - action: add_material\n'
            + '    material: "DMEM"\n'
            + '    targetWells: [A1]\n\n'
            + SHORTHAND_CONTRACT_BLOCK,
        },
        // QMS7-7 (OQ1 ruling A): the record-drafting proposal envelope. The
        // envelope shape here is the tool-declared contract the compile side
        // validates (recordDraftCompile.ts's envelope schema is its twin); the
        // TARGET record schema stays the field authority (kind→schema via the
        // corpus, fields validated against the target schema at staging).
        recordDraft: {
          type: 'object',
          // QMS7-7 FIX1 (adv-review D4): this property is the tool-declared
          // twin of recordDraftCompile.ts's RECORD_DRAFT_ENVELOPE_SCHEMA —
          // same required keys, same additionalProperties:false. The lockstep
          // test (recordDraftEnvelopeLockstep.test.ts) pins them equal so the
          // model-facing contract can never drift looser than the compile-side
          // Ajv authority.
          additionalProperties: false,
          required: ['operation'],
          description:
            'compose_record_draft only: the record proposal envelope (the record-drafting shape). For current record facets, edit-record-fields merges only changed fields allowed by the selected record’s object-edit guard, requires a target, and needs no kind or term. VERBS AND FIELDS ONLY — `operation` for creation is \"compose-record\"; `kind` is a record kind the lab\'s schema corpus declares (e.g. training-material); `fields` carries ONLY the target schema\'s declared fields (e.g. title, materialType from its enum vocabulary). NEVER an id, a kind inside fields, a state/status, a lifecycleId, or an approval/signature field — the server derives the id from the schema\'s declared pattern and the draft-ness is read-side. THE SERVER compiles this into a review card via POST /api/drafts/compile — the kind is schema-resolved, the fields run the REAL schema validate + lint, an invalid proposal yields a blocked card with path-named diagnostics — and the card only becomes actionable after the user accepts. Accept creates AT MOST ONE governed DRAFT record (compose-record) or applies AT MOST ONE governed edit to the named target record (edit-record, OQ-4 OPT-A — `term` is the compound noun in the lab\'s own words that the server resolves through the ontology-term registry; an unknown/ambiguous noun yields a blocked card, NEVER a guessed CURIE); nothing is written before Accept.',
          properties: {
            operation: { type: 'string', enum: ['compose-record', 'edit-record', 'edit-record-fields'], description: 'The registered record-drafting verb: compose a NEW record (compose-record), append a resolved compound assignment (edit-record), or merge schema-guarded fields on an existing record (edit-record-fields).' },
            kind: { type: 'string', minLength: 1, description: 'compose-record only: a record kind the lab\'s schema corpus declares — the server resolves it through the corpus and rejects an unknown kind. ABSENT on the edit-record arm (the target\'s kind is the target\'s).' },
            term: { type: 'string', minLength: 1, description: 'edit-record only: the compound noun the scientist named, in the lab\'s own words — the server resolves it through the ontology-term registry (an exact known term yields its governed CURIE; an unknown/ambiguous noun yields a blocked card, NEVER a guessed CURIE). It is NEVER a self-invented CURIE and NEVER a term the lab does not declare. ABSENT on the compose-record arm.' },
            fields: { type: 'object', description: 'For edit-record-fields, supply only changed fields under the selected record’s declared object-edit guard (experimental notes: design, conclusion, deviations, openQuestions); omit unchanged fields. Notes are narrative, never execution facts or assay approval. The proposed field values, restricted to the target schema\'s declared fields (create arm: the new record\'s fields; edit arm: the entry the edit appends). The server validates them against the target schema at compile time; unevaluated or smuggled fields are rejected.' },
          },
        },
        receiving: {
          type: 'object',
          // MATRES-RECV (OQ-2 ratified): the receiving attestation envelope —
          // the twin of the compile-side authority in
          // receiving/MaterialReceivingDraft.ts (RECEIVING_INTENT_SCHEMA),
          // same required keys, same additionalProperties:false.
          additionalProperties: false,
          required: ['operation', 'claim'],
          description:
            'compose_receiving only: the receiving attestation envelope (the receiving shape). VERBS AND DECLARED FACTS ONLY — `operation` is \"compose-receiving\"; `claim` carries the receipt assertion the scientist is attesting: {vendor: vendor words, catalogNumber?, lotNumber?, receivedByLabel?, receivedByStatus: known|approximate|unknown, occurredAtStatus: known|approximate|unknown, occurredAt? (ONLY when the scientist stated it), approximation? (e.g. \"last week\"), evidenceFileNames?}. NEVER an id, NEVER a timestamp you did not hear, NEVER a receiver you did not hear — \"I don\'t know\" is a COMPLETE answer (unknown is terminal-honest). THE SERVER compiles this into a review card: it resolves the vendor-product for CATALOG IDENTITY ONLY (a catalog hit is never evidence of custody), derives the instance entity id deterministically, runs the REAL schema validate + lint, and NOTHING is written until the scientist accepts the card; Accept writes the immutable material-receiving record AND the material-instance it brought into custody. Corrections ride supersedes + correction on the SAME kind.',
          properties: {
            operation: { type: 'string', enum: ['compose-receiving'], description: 'The registered receiving verb.' },
            claim: {
              type: 'object',
              additionalProperties: false,
              description: 'The receipt assertion in the scientist\'s own declared facts. Absent means UNKNOWN — never presumed, never synthesized.',
              properties: {
                vendor: { type: 'string', minLength: 1, description: 'The vendor in the scientist\'s words (e.g. \"Sigma\"). The server looks the vendor-product up for CATALOG IDENTITY only.' },
                catalogNumber: { type: 'string', description: 'The catalog number if stated (e.g. \"D8418\").' },
                productLabel: { type: 'string', description: 'The product in the scientist\'s words (e.g. \"Trypan Blue\").' },
                lotNumber: { type: 'string', description: 'The lot number as reported. A lot is VENDOR-SCOPED: it is never a global key and never mints an id.' },
                expirationDate: { type: 'string', description: 'Lot expiration date if stated (YYYY-MM-DD).' },
                receivedByLabel: { type: 'string', description: 'Who took custody, if the scientist said. Absent + receivedByStatus unknown is terminal-honest.' },
                receivedByStatus: { type: 'string', enum: ['known', 'approximate', 'unknown'], description: 'Q5 triple: \"I don\'t know\" is a complete answer.' },
                occurredAtStatus: { type: 'string', enum: ['known', 'approximate', 'unknown'], description: 'Arrival-time triple. A retrospective receipt is approximate or unknown — NEVER silently known=today.' },
                occurredAt: { type: 'string', description: 'ONLY a date the scientist actually stated (ISO date or date-time). The server never synthesizes it.' },
                approximation: { type: 'string', description: 'The human approximation when exact arrival is rough (e.g. \"last week\").' },
                evidenceFileNames: { type: 'array', items: { type: 'string' }, description: 'Names of evidence files (packing slip, photo) the scientist references — data references only, never inline blobs.' },
                supersedesRecordId: { type: 'string', description: 'Optional: the receipt/attestation record id this CORRECTS (supersedes). A correction is never a second arrival.' },
                correctionNote: { type: 'string', description: 'Why this corrects that record (changedFacts are derived server-side from the corrected claim).' },
              },
            },
          },
        },
        chain: {
          type: 'object',
          // MATRES-CHAIN (OQ-3(a) ratified): the execute-chain attestation
          // envelope — the twin of the compile-side authority in
          // schema/workflow/chain-draft.schema.yaml, same required keys, same
          // additionalProperties:false.
          additionalProperties: false,
          required: ['operation', 'artifactKind', 'prepared', 'aliquotCount', 'aliquots'],
          description:
            'compose_execute_chain only: the execute-chain attestation envelope (the chain shape). VERBS AND DECLARED FACTS ONLY — `operation` is "compose-execute-chain"; `artifactKind` is "attestation-chain" for DONE work (every claim completed|unknown|reported-by-other — proposed is a wall, not a default) or "plan-slot-reference" for INSTRUCTED work ("decide to make" — attests nothing physical, stages zero physical records). `prepared` carries what you made and how much ({name, volume:{value,unit}}); `aliquotCount` + `aliquots` carry the split (each {disposition: stored|consumed, volume, storage?{temperature_C,location}, occurredAtStatus: known|approximate|unknown, occurredAt? ONLY when stated}); `attested` carries the DECLARED posture ({claimStatus, occurredAtStatus triple, occurredAt? ONLY when stated, attestorLabel?}) — "I don\'t know" is a COMPLETE answer (unknown is terminal-honest). NEVER an id, NEVER a timestamp you did not hear, NEVER a storage condition you did not hear. THE SERVER compiles this into ONE review card: it derives every record id deterministically from the draft content, runs the REAL schema validate + lint + the declared arithmetic policy (aliquot volumes must not exceed the prepared volume; the counts must reconcile), and NOTHING is written until the scientist accepts the card; Accept writes the preparation, the prepared material, every aliquot, and the attestation as ONE reviewed act. A consumed aliquot whose whole life is inside this session is staged consumed AT CREATION; consuming an aliquot that already exists in another session is OUT OF SCOPE and is refused by name, never silently converted.',
          properties: {
            operation: { type: 'string', enum: ['compose-execute-chain'], description: 'The registered chain verb.' },
            artifactKind: { type: 'string', enum: ['attestation-chain', 'plan-slot-reference'], description: 'Declared posture: done-work attestation vs instructed plan-slot. The default is VISIBLE on the card, never silent.' },
            plan: { type: 'object', additionalProperties: false, required: ['recordId'], properties: { recordId: { type: 'string', description: 'The pinned plan (event-graph) record id this chain is drafted against, when the drafting context carries one. READ-ONLY.' } }, description: 'Optional pinned plan; its requirement occurrences are the fulfillment claims\' referents.' },
            prepared: {
              type: 'object',
              additionalProperties: false,
              required: ['name', 'volume'],
              properties: {
                name: { type: 'string', description: 'What you made, in your words.' },
                volume: { type: 'object', additionalProperties: false, required: ['value', 'unit'], properties: { value: { type: 'number' }, unit: { type: 'string' } }, description: 'How much you made.' },
              },
              description: 'The preparation.',
            },
            aliquotCount: { type: 'integer', minimum: 1, description: 'The DECLARED aliquot count; the server reconciles it against the aliquots list.' },
            aliquots: {
              type: 'array',
              minItems: 1,
              items: {
                type: 'object',
                additionalProperties: false,
                required: ['disposition', 'volume'],
                properties: {
                  disposition: { type: 'string', enum: ['stored', 'consumed'], description: 'Declared truth-for-the-day for this aliquot.' },
                  volume: { type: 'object', additionalProperties: false, required: ['value', 'unit'], properties: { value: { type: 'number' }, unit: { type: 'string' } } },
                  storage: { type: 'object', additionalProperties: false, properties: { temperature_C: { type: 'number' }, location: { type: 'string' } }, description: 'The storage condition ONLY as stated ("at -20"). Absent means unstated, never presumed.' },
                  occurredAtStatus: { type: 'string', enum: ['known', 'approximate', 'unknown'], description: 'Per-aliquot occurrence triple. "today" is approximate unless a time was stated.' },
                  occurredAt: { type: 'string', description: 'ONLY a time the scientist actually stated. The server never synthesizes it.' },
                  approximation: { type: 'string', description: 'The human approximation when exact time is rough (e.g. "today").' },
                },
              },
              description: 'The split: one entry per aliquot.',
            },
            attested: {
              type: 'object',
              additionalProperties: false,
              required: ['claimStatus', 'occurredAtStatus'],
              properties: {
                claimStatus: { type: 'string', enum: ['completed', 'unknown', 'reported-by-other'], description: 'DECLARED posture — never derived. proposed is a wall for attestation-chains.' },
                occurredAtStatus: { type: 'string', enum: ['known', 'approximate', 'unknown'], description: 'Q5 triple: "I don\'t know" is a complete answer.' },
                occurredAt: { type: 'string', description: 'ONLY a time the scientist actually stated.' },
                approximation: { type: 'string', description: 'The human approximation when exact time is rough.' },
                attestorLabel: { type: 'string', description: 'Who attests, if the scientist said. Absent + unknown is terminal-honest.' },
                performerLabel: { type: 'string', description: 'Who performed the work, if someone else did (reported-by-other).' },
                accountSupplierLabel: { type: 'string', description: 'Who told you, if reported-by-other.' },
              },
              description: 'The DECLARED attestation posture (never derived; attestedAt is stamped by the server at Accept, never here).',
            },
            consumeExistingAliquotRef: { type: 'string', description: 'OUT OF SCOPE this wave: consuming an aliquot that already exists durably (cross-session) is refused by name, never silently converted.' },
          },
        },
      },
    },
  },
};

/**
 * PB-CH-4b — render the forced draft tool with the REGISTERED surface ids in
 * its two surface descriptions.
 *
 * WHY: gate run-5 showed the model cannot know the legal surface ids — the
 * static descriptions name a hardcoded example pair, and the model guessed
 * `surface: "protocol"` and was (correctly) rejected by the compiler's
 * UNSUPPORTED_SURFACE. The menu was blind; the vocabulary is DATA
 * (schema/registry/surfaces/surfaces.yaml via deps.surfaces), so it arrives
 * here as data (repo rule #1).
 *
 * WHAT THIS IS NOT: no enum, no validation, no membership branch. The single
 * membership authority stays `workstateCompile.ts` UNSUPPORTED_SURFACE (repo
 * rule #3) — an enum here would duplicate policy in a second place and break
 * dynamic registry edits. This is pure rendering of declared ids into the two
 * description strings.
 *
 * Fallback: with no ids the static const is returned BY REFERENCE —
 * byte-identical, so every existing pin on AGENT_INTENT_TOOL_DEF keeps
 * passing. The static const is never mutated (the def is cloned).
 */
export function buildAgentIntentToolDef(surfaceIds?: readonly string[], registry?: readonly import('../surfaces/surfaces.js').SurfaceSpec[]): ToolDefinition {
  if (surfaceIds === undefined || surfaceIds.length === 0) {
    return AGENT_INTENT_TOOL_DEF;
  }
  const def = structuredClone(AGENT_INTENT_TOOL_DEF);
  const params = def.function.parameters as {
    properties: {
      action?: { properties?: { surface?: { description?: string } } };
      workstate?: { properties?: { tabs?: { items?: { properties?: { surface?: { description?: string } } } } } };
    };
  };
  const registeredIds = surfaceIds.join(', ');
  const actionSurface = params.properties.action?.properties?.surface;
  if (actionSurface) {
    actionSurface.description = `open-surface: a registered surface id — registered ids: ${registeredIds}. Nothing else is valid.`;
  }
  if (registry?.some(s => s.chatNavigation)) {
    // Publish names and capabilities only. The browser owns route construction.
    const fields = def.function.parameters.properties as Record<string, Record<string, unknown>>;
    const destinations = registry.filter(s => s.chatNavigation);
    const map = destinations.map(s => {
      const nav = s.chatNavigation!;
      const views = Object.entries(nav.views ?? {}).map(([id,names]) => id+' ('+names.join(', ')+')');
      return [s.id, s.aiRole || s.label, [...nav.names ?? [],...nav.localEditorNames ?? [],...nav.editorNames ?? []].join(', '), Object.keys(s.params ?? {}).join(', '),
        views.length ? 'views '+views.join(' / ') : ''].filter(Boolean).join(' | ');
    });
    const intents = fields.intent!.enum as string[];
    intents.push('navigate');
    fields.surface = {type:'string',enum:destinations.map(s=>s.id),
      description:'navigate only. Choose a destination for a navigation request. Current workspace bindings supply IDs. Never edit the plan to change views. Destinations, purpose, aliases, requirements and views:\n'+map.join('\n')};
    fields.view = {type:'string',description:'navigate only. Optional view ID declared for the chosen surface.'};
    fields.target = {type:'string',enum:['current-run'],description:'Optional current run scope for navigate.'};
  }
  const tabSurface = params.properties.workstate?.properties?.tabs?.items?.properties?.surface;
  if (tabSurface) {
    tabSurface.description = `A registered surface id — registered ids: ${registeredIds}. Nothing else is valid.`;
  }
  return def;
}

// Project the declaration for interactive discovery without duplicating job
// instructions in tool descriptions. Keep all validation and registry fields.
export function interactiveIntentTool(definition: ToolDefinition): ToolDefinition {
  const tool = structuredClone(definition);
  tool.function.description = 'Submit one proposed intent, clarification or answer.';
  const fields = tool.function.parameters.properties as Record<string, Record<string, unknown>>;
  const labels: Record<string, string> = {
    intent: 'Requested operation. Use answer for discussion and lookup without editing.',
    text: 'Your reply to the scientist. Required for answer, optional with event_shorthand.',
    shorthand: 'event_shorthand scientist-intent YAML. Include intentId and actions.',
    gcReview: 'gc_review proposal for the current review.',
    runExecution: 'run_execution proposal for the selected run.',
    protocolMethod: 'protocol_method proposal.',
    clarificationRequests: 'Unresolved decisions, one stable ID per question.',
    equipmentRequirements: 'Bench instruments for the proposed draft.',
    records: 'New record proposals for review.',
    action: 'workspace_action envelope.',
    workstate: 'compose_workstate proposal.',
    analysis: 'compose_analysis proposal.',
    recordDraft: 'compose_record_draft proposal.',
    receiving: 'compose_receiving attestation proposal.',
    chain: 'compose_execute_chain proposal.',
  };
  for (const [key, label] of Object.entries(labels)) {
    const field = fields[key];
    if (field) field.description = label;
  }
  return tool;
}

export interface AgentIntentArgs {
  intent: 'event_graph' | 'deck_layout' | 'create_record' | 'event_edit' | 'protocol_edit' | 'workspace_action' | 'run_execution' | 'gc_review' | 'protocol_method' | 'compose_workstate' | 'compose_analysis' | 'query_workstate_history' | 'event_shorthand' | 'compose_record_draft' | 'compose_receiving' | 'compose_execute_chain' | 'sequence_action' | 'answer' | 'unknown';
  platformId?: string;
  variantId?: string;
  /**
   * protocol_edit only: the ops envelope EXACTLY as the model emitted it. The
   * parser retains the array by reference — no copy, filter, or reorder — so
   * the schema validator sees the model's own answer, and the emission path
   * re-emits that same validated array. (Parsing happens BEFORE validation;
   * any "help" here would silently mutate the proposal under audit.)
   */
  ops?: unknown[];
  /** protocol_edit only: explicit target protocol record id, if stated. */
  protocolId?: string;
  /**
   * workspace_action only (PB-CH-1): the agent-action envelope EXACTLY as the
   * model emitted it — retained by reference, no copy/filter (the protocol_edit
   * `ops` discipline). The server compiler (compileWorkspaceAction) validates
   * and resolves it; the parser never "helps".
   */
  action?: Record<string, unknown>;
  /**
   * compose_workstate only (PB-CH-4): the workstate proposal envelope EXACTLY
   * as the model emitted it — retained by reference, no copy/filter (the same
   * `ops`/`action` discipline). The orchestrator emits it VERBATIM as a
   * `workstate_proposal` event; the drafts compile endpoint (Ajv against the
   * registered workstate-intent $id + canAccept) is the trust boundary. The
   * parser never "helps" and never compiles.
   */
  workstate?: Record<string, unknown>;
  protocolMethod?: Record<string,unknown>;
  gcReview?: Record<string,unknown>;
  runExecution?: Record<string,unknown>;
  /**
   * compose_analysis only (PB-CH-5): the analysis proposal envelope EXACTLY as
   * the model emitted it — retained by reference, no copy/filter (the same
   * `ops`/`action`/`workstate` discipline). The orchestrator emits it VERBATIM
   * as an `analysis_proposal` event; the drafts compile endpoint (Ajv against
   * the registered analysis-intent $id + canAccept) is the trust boundary. The
   * parser never "helps" and never compiles.
   */
  analysis?: Record<string, unknown>;
  /**
   * query_workstate_history only (PB-CH-8): the ledger query envelope EXACTLY
   * as the model emitted it — retained by reference, no copy/filter (the same
   * `ops`/`action`/`workstate`/`analysis` discipline). The orchestrator hands
   * it to ledgerQuery.ts, which resolves the term/recordId through the spine
   * and takes the time anchor from SERVER-KNOWN audit occurredAt only — a
   * model-proposed timestamp or id is never trusted (decision §4.4). The
   * parser never "helps" and never queries.
   */
  ledgerQuery?: Record<string, unknown>;
  /**
   * event_shorthand only (SHORTHAND-CHAT, OQ2 ruling): the scientist-intent YAML
   * document EXACTLY as the model emitted it — retained by reference, no copy/
   * repair (the same `ops`/`action`/`workstate`/`analysis` discipline). The
   * orchestrator hands it to `parseScientistIntent` (Ajv sole authority,
   * validate-in-place, NEVER a repaired re-parse) and then to the FROZEN
   * deterministic compiler; the parser never "helps" and never compiles.
   */
  shorthand?: string;
  /**
   * compose_record_draft only (QMS7-7, OQ1 ruling A): the record proposal
   * envelope EXACTLY as the model emitted it — retained by reference, no
   * copy/filter (the same `ops`/`action`/`workstate`/`analysis` discipline).
   * The orchestrator emits it VERBATIM as a `record_draft_proposal` event;
   * the drafts compile endpoint (the 'record-drafting' adapter — schema
   * resolution + validate + lint + canAccept) is the trust boundary. The
   * parser never "helps" and never compiles.
   */
  recordDraft?: Record<string, unknown>;
  /** MATRES-RECV (OQ-2 ratified): the receiving attestation envelope, carried verbatim. */
  receiving?: Record<string, unknown>;
  /** MATRES-CHAIN (OQ-3(a) ratified): the execute-chain attestation envelope, carried verbatim. */
  chain?: Record<string, unknown>;
  /** SEQ-ANSWER-CONTRACT-1: the answer text payload — the model's direct response to a question. Absent when the intent is not 'answer' or when the model provides no text. */
  text?: string;
}

/** Decode the selected intent from an agent_intent args payload. */
export function parseAgentIntentArgs(args: Record<string, unknown>): AgentIntentArgs {
  const intent = args.intent;
  if (intent === 'navigate') {
    if (typeof args.surface !== 'string' || !args.surface.trim() ||
        (args.target !== undefined && args.target !== 'current-run') ||
        Object.keys(args).some(key => !['intent','surface','view','target'].includes(key))) return {intent:'unknown'};
    return {intent:'workspace_action',action:{action:'open-surface',surface:args.surface,
      ...(args.view !== undefined ? {view:args.view} : {}),
      ...(args.target ? {scope:args.target} : {})}};
  }
  if (intent === 'answer') {
    // SEQ-ANSWER-CONTRACT-1: answer requires a non-empty text payload.
    // Fail-closed: no text or empty text → unknown (step 3).
    if (typeof args.text === 'string' && args.text.trim().length > 0) {
      return { intent: 'answer', text: args.text };
    }
    return { intent: 'unknown' };
  }
  if (intent === 'event_graph' || intent === 'deck_layout' || intent === 'create_record' || intent === 'sequence_action' || intent === 'event_edit' || intent === 'protocol_edit' || intent === 'workspace_action' || intent === 'protocol_method' || intent === 'run_execution' || intent === 'gc_review' || intent === 'compose_workstate' || intent === 'compose_analysis' || intent === 'query_workstate_history' || intent === 'event_shorthand' || intent === 'compose_record_draft' || intent === 'compose_receiving' || intent === 'compose_execute_chain') {
    return {
      intent,
      ...((intent === 'gc_review' || intent === 'event_shorthand') && typeof args.text === 'string' && args.text.trim() ? {text:args.text} : {}),
      ...(typeof args.platformId === 'string' && args.platformId.trim().length > 0 ? { platformId: args.platformId.trim() } : {}),
      ...(typeof args.variantId === 'string' && args.variantId.trim().length > 0 ? { variantId: args.variantId.trim() } : {}),
      ...(intent === 'protocol_edit' && Array.isArray(args.ops) ? { ops: args.ops } : {}),
      ...(intent === 'protocol_edit' && typeof args.protocolId === 'string' && args.protocolId.trim().length > 0
        ? { protocolId: args.protocolId.trim() }
        : {}),
      ...(intent === 'workspace_action' && args.action !== null && typeof args.action === 'object' && !Array.isArray(args.action)
        ? { action: args.action as Record<string, unknown> }
        : {}),
      ...(intent === 'gc_review' && args.gcReview && typeof args.gcReview==='object' && !Array.isArray(args.gcReview)?{gcReview:args.gcReview as Record<string,unknown>}:{}),
      ...(intent === 'run_execution' && args.runExecution && typeof args.runExecution==='object' && !Array.isArray(args.runExecution)?{runExecution:args.runExecution as Record<string,unknown>}:{}),
      ...(intent === 'protocol_method' && args.protocolMethod && typeof args.protocolMethod === 'object' && !Array.isArray(args.protocolMethod) ? {protocolMethod:args.protocolMethod as Record<string,unknown>} : {}),
      ...(intent === 'compose_workstate' && args.workstate !== null && typeof args.workstate === 'object' && !Array.isArray(args.workstate)
        ? { workstate: args.workstate as Record<string, unknown> }
        : {}),
      ...(intent === 'compose_analysis' && args.analysis !== null && typeof args.analysis === 'object' && !Array.isArray(args.analysis)
        ? { analysis: args.analysis as Record<string, unknown> }
        : {}),
      ...(intent === 'query_workstate_history' && args.ledgerQuery !== null && typeof args.ledgerQuery === 'object' && !Array.isArray(args.ledgerQuery)
        ? { ledgerQuery: args.ledgerQuery as Record<string, unknown> }
        : {}),
      // event_shorthand: the YAML document is carried VERBATIM (by value, no
      // trim/repair — parseScientistIntent + Ajv are the sole authorities).
      ...(intent === 'event_shorthand' && typeof args.shorthand === 'string' && args.shorthand.trim().length > 0
        ? { shorthand: args.shorthand }
        : {}),
      // QMS7-7: the record proposal envelope is carried VERBATIM (by reference,
      // no copy/filter — the drafts compile endpoint is the trust boundary).
      ...(intent === 'compose_record_draft' && args.recordDraft !== null && typeof args.recordDraft === 'object' && !Array.isArray(args.recordDraft)
        ? { recordDraft: args.recordDraft as Record<string, unknown> }
        : {}),
      // MATRES-RECV (OQ-2 ratified): the receiving attestation envelope is carried
      // VERBATIM (by reference, no copy/filter — the drafts compile endpoint is
      // the trust boundary), same discipline as the recordDraft envelope above.
      ...(intent === 'compose_receiving' && args.receiving !== null && typeof args.receiving === 'object' && !Array.isArray(args.receiving)
        ? { receiving: args.receiving as Record<string, unknown> }
        : {}),
      // MATRES-CHAIN (OQ-3(a) ratified): the execute-chain attestation envelope
      // is carried VERBATIM (by reference, no copy/filter — the drafts compile
      // endpoint is the trust boundary), same discipline as the receiving
      // envelope above.
      ...(intent === 'compose_execute_chain' && args.chain !== null && typeof args.chain === 'object' && !Array.isArray(args.chain)
        ? { chain: args.chain as Record<string, unknown> }
        : {}),
    };
  }
  return { intent: 'unknown' };
}


function asRecord(v: unknown): Record<string, unknown> | null {
  return v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
}

function parseConcentrationValue(raw: unknown): { value: number; unit: string; basis?: string } | undefined {
  const record = asRecord(raw);
  if (!record || typeof record.value !== 'number' || !Number.isFinite(record.value)) return undefined;
  if (typeof record.unit !== 'string' || record.unit.trim().length === 0) return undefined;
  return {
    value: record.value,
    unit: record.unit.trim(),
    ...(typeof record.basis === 'string' && record.basis.trim() ? { basis: record.basis.trim() } : {}),
  };
}

function parseMaterials(raw: unknown): GroundedMaterial[] {
  if (!Array.isArray(raw)) return [];
  const out: GroundedMaterial[] = [];
  for (const item of raw) {
    const r = asRecord(item);
    if (!r) continue;
    const ref = asRecord(r.ref);
    if (!ref) continue;
    if (typeof ref.curie === 'string' && ref.curie.length > 0) {
      const m: GroundedMaterial = { ref: { curie: ref.curie } };
      if (typeof r.slot === 'string') m.slot = r.slot;
      if (typeof r.role === 'string') m.role = r.role;
      if (typeof r.count === 'number' && Number.isFinite(r.count)) m.count = r.count;
      const volume = parseQuantityObject(r.volume);
      if (volume) m.volume = volume;
      const concentration = parseConcentrationValue(r.concentration);
      if (concentration) m.concentration = concentration;
      out.push(m);
    } else {
      const mint = asRecord(ref.mint);
      if (mint && typeof mint.label === 'string' && mint.label.length > 0) {
        const ref2: { mint: { label: string; domain?: string } } = { mint: { label: mint.label } };
        if (typeof mint.domain === 'string') ref2.mint.domain = mint.domain;
        const m: GroundedMaterial = { ref: ref2 };
        if (typeof r.slot === 'string') m.slot = r.slot;
        if (typeof r.role === 'string') m.role = r.role;
        if (typeof r.count === 'number' && Number.isFinite(r.count)) m.count = r.count;
        const volume = parseQuantityObject(r.volume);
        if (volume) m.volume = volume;
        const concentration = parseConcentrationValue(r.concentration);
        if (concentration) m.concentration = concentration;
        out.push(m);
      }
    }
  }
  return out;
}

/** Read `{value,unit}` (with optional commas) from a draft volume object. */
function parseQuantityObject(raw: unknown): { value: number; unit: string } | undefined {
  const record = asRecord(raw);
  if (!record) return undefined;
  const value = typeof record.value === 'number' && Number.isFinite(record.value) ? record.value
    : typeof record.value === 'string' && record.value.trim() ? parseCommaNumber(record.value) : NaN;
  if (!Number.isFinite(value)) return undefined;
  if (typeof record.unit !== 'string' || record.unit.trim().length === 0) return undefined;
  return { value, unit: record.unit.trim() };
}

function parseCommaNumber(text: string): number {
  const cleaned = text.replace(/[,\s]/g, '');
  const n = Number(cleaned);
  return Number.isFinite(n) ? n : NaN;
}

let agCounter = 0;
function newActionGroupId(): string {
  agCounter = (agCounter + 1) % 100000;
  return `ag-${Date.now().toString(36)}-${agCounter.toString(36)}`;
}

function parseEvents(raw: unknown): PlateEventProposal[] {
  if (!Array.isArray(raw)) return [];
  const ts = new Date().toISOString();
  const out: PlateEventProposal[] = [];
  for (const item of raw) {
    const e = asRecord(item);
    if (!e || typeof e.verb !== 'string' || e.verb.length === 0) continue;
    const materials = parseMaterials(e.materials);
    const event: PlateEventProposal = {
      eventId: typeof e.eventId === 'string' && e.eventId ? e.eventId : `evt-${newActionGroupId()}`,
      event_type: typeof e.event_type === 'string' ? e.event_type : e.verb,
      verb: e.verb,
      vocabPackId: typeof e.vocabPackId === 'string' ? e.vocabPackId : '',
      details: asRecord(e.details) ?? {},
      provenance: { actor: 'ai-agent', timestamp: ts, method: 'automated', actionGroupId: newActionGroupId() },
    };
    if (materials.length > 0) event.materials = materials;
    if (typeof e.t_offset === 'string') event.t_offset = e.t_offset;
    if (typeof e.notes === 'string') event.notes = e.notes;
    out.push(event);
  }
  return out;
}

function parseClarification(raw: unknown): AgentClarification | undefined {
  const c = asRecord(raw);
  if (!c) return undefined;
  const optionsRaw = Array.isArray(c.options) ? c.options : [];
  const options = optionsRaw
    .map((o): AgentClarificationOption | null => {
      const oo = asRecord(o);
      if (!oo || typeof oo.id !== 'string' || typeof oo.label !== 'string') return null;
      const out: AgentClarificationOption = { id: oo.id, label: oo.label };
      if (typeof oo.snippet === 'string') out.snippet = oo.snippet;
      if (typeof oo.source === 'string') out.source = oo.source;
      if (typeof oo.score === 'number' && Number.isFinite(oo.score)) out.score = oo.score;
      const ref = asRecord(oo.ref);
      if (ref) out.ref = ref;
      return out;
    })
    .filter((o): o is AgentClarificationOption => o !== null);
  if (typeof c.prompt === 'string' && typeof c.entityType === 'string' && Array.isArray(c.options)) {
    const result: AgentClarification = { prompt: c.prompt, entityType: c.entityType, options };
    if (typeof c.id === 'string') result.id = c.id;
    if (c.menuProvider === '/m' || c.menuProvider === '/l' || c.menuProvider === '/e' || c.menuProvider === 'choice') result.menuProvider = c.menuProvider;
    if (typeof c.query === 'string') result.query = c.query;
    if (typeof c.roleId === 'string') result.roleId = c.roleId;
    if (typeof c.slot === 'string') result.slot = c.slot;
    if (typeof c.snippet === 'string') result.snippet = c.snippet;
    if (typeof c.allowCreateLocal === 'boolean') result.allowCreateLocal = c.allowCreateLocal;
    return result;
  }
  return undefined;
}

function parseLabwareAdditions(raw: unknown): AgentLabwareAddition[] {
  if (!Array.isArray(raw)) return [];
  const out: AgentLabwareAddition[] = [];
  for (const item of raw) {
    const r = asRecord(item);
    if (!r || typeof r.recordId !== 'string' || r.recordId.length === 0) continue;
    const entry: AgentLabwareAddition = { recordId: r.recordId };
    if (typeof r.reason === 'string') entry.reason = r.reason;
    if (typeof r.deckSlot === 'string') entry.deckSlot = r.deckSlot;
    out.push(entry);
  }
  return out;
}

function inferLabwareClassCurie(text: string): string | undefined {
  const lower = text.toLowerCase();
  if (/1536\s*[-_ ]?\s*well/.test(lower)) return 'CL:1536_well_plate';
  if (/384\s*[-_ ]?\s*well/.test(lower)) return 'CL:384_well_plate';
  if (/96\s*[-_ ]?\s*(deep\s*well|deepwell)/.test(lower)) return 'CL:96_deepwell_plate';
  if (/96\s*[-_ ]?\s*well/.test(lower)) return 'CL:96_well_plate';
  if (/48\s*[-_ ]?\s*well/.test(lower)) return 'CL:48_well_plate';
  if (/24\s*[-_ ]?\s*well/.test(lower) && /reservoir|reagent/.test(lower)) return 'CL:24_well_reservoir_vertical_384_pitch';
  if (/24\s*[-_ ]?\s*well/.test(lower)) return 'CL:24_well_plate';
  if (/16\s*[-_ ]?\s*well/.test(lower) && /reservoir|reagent/.test(lower)) return 'CL:16_well_reservoir_horizontal_384_pitch';
  if (/12\s*[-_ ]?\s*well/.test(lower) && /reservoir|reagent/.test(lower)) return 'CL:12_well_reservoir_vertical';
  if (/12\s*[-_ ]?\s*well/.test(lower)) return 'CL:12_well_plate';
  if (/8\s*[-_ ]?\s*well/.test(lower) && /reservoir|reagent/.test(lower)) return 'CL:8_well_reservoir_horizontal';
  if (/6\s*[-_ ]?\s*well/.test(lower)) return 'CL:6_well_plate';
  if (/(single|one)\s*[-_ ]?\s*well/.test(lower) && /reservoir|reagent/.test(lower)) return 'CL:single_well_reservoir_sbs';
  if (/50\s*ml/.test(lower) && /tube/.test(lower)) return 'CL:tube_rack_50ml';
  if (/15\s*ml/.test(lower) && /tube/.test(lower)) return 'CL:tube_rack_15ml';
  if (/5\s*ml/.test(lower) && /tube/.test(lower)) return 'CL:tube_rack_5ml';
  if (/2\s*ml/.test(lower) && /tube/.test(lower)) return 'CL:tube_rack_2ml';
  if (/(1\.5|1p5)\s*ml/.test(lower) && /tube/.test(lower)) return 'CL:tube_rack_1p5ml';
  if (/tube/.test(lower) && /rack|set/.test(lower)) return 'CL:tube_rack';
  return undefined;
}

function inferLabwareConstraints(text: string): string[] {
  const lower = text.toLowerCase();
  const constraints: string[] = [];
  const add = (curie: string) => {
    if (!constraints.includes(curie)) constraints.push(curie);
  };
  if (/\bblack\b|all[-_ ]black/.test(lower)) add('CL:black');
  if (/\bclear\b/.test(lower)) add('CL:clear');
  if (/white/.test(lower)) add('CL:white');
  if (/low[-_ ]?binding|non[-_ ]?binding/.test(lower)) add('CL:low_binding');
  if (/high[-_ ]?binding/.test(lower)) add('CL:high_binding');
  if (/flat[-_ ]?bottom/.test(lower)) add('CL:flat_bottom');
  if (/u[-_ ]?bottom/.test(lower)) add('CL:u_bottom');
  if (/v[-_ ]?bottom/.test(lower)) add('CL:v_bottom');
  if (/glass[-_ ]?bottom|glass/.test(lower)) add('CL:glass_bottom');
  if (/film[-_ ]?bottom|imaging/.test(lower)) add('CL:imaging_bottom');
  if (/polystyrene|\bps\b/.test(lower)) add('CL:polystyrene');
  if (/polypropylene|\bpp\b/.test(lower)) add('CL:polypropylene');
  return constraints;
}

function inferTubeVolumeClass(text: string): AgentLabwareRequirement['tubeVolumeClass'] | undefined {
  const lower = text.toLowerCase();
  if (/50\s*ml/.test(lower)) return '50ml';
  if (/15\s*ml/.test(lower)) return '15ml';
  if (/5\s*ml/.test(lower)) return '5ml';
  if (/2\s*ml/.test(lower)) return '2ml';
  if (/(1\.5|1p5)\s*ml/.test(lower)) return '1.5ml';
  return undefined;
}

function inferDeckSlot(text: string): string | undefined {
  const explicit = text.match(/\b(?:deck\s*)?slot\s+([A-Z][0-9]{1,2})\b/i);
  if (explicit?.[1]) return explicit[1].toUpperCase();
  const compact = text.match(/\b([A-Z][0-9]{1,2})\b/i);
  if (compact?.[1]) return compact[1].toUpperCase();
  return undefined;
}

function labwareRequirementFromAddition(addition: AgentLabwareAddition): AgentLabwareRequirement | null {
  const text = `${addition.recordId} ${addition.reason ?? ''}`;
  const classCurie = inferLabwareClassCurie(text);
  if (!classCurie) return null;

  const recordIdLooksInvented = /^LBW[-_:]/i.test(addition.recordId);
  const recordIdLooksConcreteDefinition = /[/@]/.test(addition.recordId);
  const recordIdLooksLikeDescription = !recordIdLooksConcreteDefinition && /plate|well|reservoir|tube|rack|deepwell/i.test(addition.recordId);
  if (!recordIdLooksInvented && !recordIdLooksLikeDescription) return null;

  const constraints = inferLabwareConstraints(text);
  const entry: AgentLabwareRequirement = {
    classCurie,
    specificity: constraints.length > 0 ? 'constrained' : 'generic',
  };
  if (typeof addition.reason === 'string') entry.reason = addition.reason;
  const deckSlot = typeof addition.deckSlot === 'string' ? addition.deckSlot : inferDeckSlot(text);
  if (deckSlot) entry.deckSlot = deckSlot;
  if (constraints.length > 0) entry.constraints = constraints;
  const tubeVolumeClass = inferTubeVolumeClass(text);
  if (tubeVolumeClass) entry.tubeVolumeClass = tubeVolumeClass;
  return entry;
}

function labwareRequirementFromClarification(clarification: AgentClarification | undefined, notes: string[]): AgentLabwareRequirement | null {
  if (!clarification || !/labware|plate|reservoir|tube/i.test(clarification.entityType)) return null;
  const optionText = clarification.options
    .map((option) => `${option.label} ${option.snippet ?? ''}`)
    .join(' ');
  const text = `${clarification.prompt} ${notes.join(' ')} ${optionText}`;
  const classCurie = inferLabwareClassCurie(text);
  if (!classCurie) return null;
  const entry: AgentLabwareRequirement = {
    classCurie,
    specificity: 'generic',
    reason: notes[0] ?? clarification.prompt,
  };
  const deckSlot = inferDeckSlot(text);
  if (deckSlot) entry.deckSlot = deckSlot;
  const tubeVolumeClass = inferTubeVolumeClass(text);
  if (tubeVolumeClass) entry.tubeVolumeClass = tubeVolumeClass;
  return entry;
}

function parseLabwareRequirements(raw: unknown): AgentLabwareRequirement[] {
  if (!Array.isArray(raw)) return [];
  const out: AgentLabwareRequirement[] = [];
  for (const item of raw) {
    const r = asRecord(item);
    if (!r || typeof r.classCurie !== 'string' || r.classCurie.length === 0) continue;
    const entry: AgentLabwareRequirement = { classCurie: r.classCurie };
    if (typeof r.handle === 'string') entry.handle = r.handle;
    if (typeof r.reason === 'string') entry.reason = r.reason;
    if (typeof r.deckSlot === 'string') entry.deckSlot = r.deckSlot;
    if (Array.isArray(r.constraints)) entry.constraints = r.constraints.filter((c): c is string => typeof c === 'string' && c.length > 0);
    if (r.specificity === 'generic' || r.specificity === 'constrained' || r.specificity === 'concrete') entry.specificity = r.specificity;
    if (r.tubeVolumeClass === '1.5ml' || r.tubeVolumeClass === '2ml' || r.tubeVolumeClass === '5ml' || r.tubeVolumeClass === '15ml' || r.tubeVolumeClass === '50ml') entry.tubeVolumeClass = r.tubeVolumeClass;
    if (typeof r.rows === 'number') entry.rows = r.rows;
    if (typeof r.columns === 'number') entry.columns = r.columns;
    out.push(entry);
  }
  return out;
}

/**
 * Bench equipment requirements. Equipment is not labware: an entry names either an
 * `EQP-` record (records-first) or a class — `equipment:<kind>` for a generic kind,
 * or an `EQC-` id for a specific evidenced model. A malformed entry is DROPPED, not
 * coerced: inventing equipment the user never asked for is worse than a skip.
 */
function parseEquipmentRequirements(raw: unknown): AgentEquipmentRequirement[] {
  if (!Array.isArray(raw)) return [];
  const out: AgentEquipmentRequirement[] = [];
  for (const item of raw) {
    const r = asRecord(item);
    if (!r) continue;
    const classCurie = typeof r.classCurie === 'string' && r.classCurie.length > 0 ? r.classCurie : undefined;
    const recordId = typeof r.recordId === 'string' && r.recordId.length > 0 ? r.recordId : undefined;
    if (!classCurie && !recordId) continue;
    const entry: AgentEquipmentRequirement = {};
    if (classCurie) entry.classCurie = classCurie;
    if (recordId) entry.recordId = recordId;
    if (typeof r.handle === 'string') entry.handle = r.handle;
    if (typeof r.reason === 'string') entry.reason = r.reason;
    if (typeof r.source === 'string') entry.source = r.source;
    const settings = asRecord(r.settings);
    if (settings) entry.settings = settings;
    out.push(entry);
  }
  return out;
}

/**
 * Equipment the draft wants AUTHORED (the add, as opposed to a placement of
 * something that exists). An entry without a name is dropped — a nameless
 * instrument cannot be created honestly.
 */
/** Every field the emission contract recognises. Anything else is reported back. */
const KNOWN_SUBMISSION_KEYS = new Set([
  'intent', 'platformId', 'variantId',
  'ops', 'protocolId',
  'events', 'notes', 'unresolvedRefs', 'clarification', 'clarificationRequests',
  'labwareRequirements', 'labwareAdditions', 'equipmentRequirements',
  'records', 'alsoPlace',
]);

export function parseRecordCreations(raw: unknown): AgentRecordCreation[] {
  if (!Array.isArray(raw)) return [];
  const str = (value: unknown): string | undefined =>
    typeof value === 'string' && value.trim().length > 0 ? value.trim() : undefined;
  /** A class token must look like one: `equipment:<kind>` or an EQ[PC]- id. */
  const classToken = (value: unknown): string | undefined => {
    const token = str(value);
    return token && /^(equipment:|EQ[PC]-)/i.test(token) ? token : undefined;
  };
  const out: AgentRecordCreation[] = [];
  for (const item of raw) {
    const r = asRecord(item);
    if (!r) continue;
    // Local models do not always use our exact key names. The contract's job is to
    // capture the intent, so the obvious spellings are accepted — and anything still
    // unusable is REPORTED (see the empty-submission note) rather than dropped in
    // silence.
    const name = str(r.name) ?? str(r.equipmentName) ?? str(r.label) ?? str(r.title);
    if (!name) continue;
    const kind = creationKind(r.kind ?? r.recordKind ?? r.type);
    if (!kind) continue;
    const entry: AgentRecordCreation = { kind, name };
    if (typeof r.handle === 'string') entry.handle = r.handle;
    const classKind = classToken(r.classKind) ?? classToken(r.class);
    if (classKind) entry.classKind = classKind;
    const classRecordId = str(r.classRecordId) ?? str(r.classId);
    if (classRecordId) entry.classRecordId = classRecordId;
    const curie = str(r.curie) ?? str(r.ontologyId);
    if (curie) entry.curie = curie;
    const domain = str(r.domain);
    if (domain) entry.domain = domain;
    const labwareType = str(r.labwareType) ?? str(r.type_);
    if (labwareType) entry.labwareType = labwareType;
    const format = asRecord(r.format);
    if (format) {
      // Pick the fields the contract declares, so a stray key cannot ride along.
      const picked: NonNullable<AgentRecordCreation['format']> = {};
      if (typeof format.rows === 'number') picked.rows = format.rows;
      if (typeof format.cols === 'number') picked.cols = format.cols;
      if (typeof format.wellCount === 'number') picked.wellCount = format.wellCount;
      if (Object.keys(picked).length > 0) entry.format = picked;
    }
    if (typeof r.source === 'string') entry.source = r.source;
    if (typeof r.reason === 'string') entry.reason = r.reason;
    const settings = asRecord(r.settings);
    if (settings) entry.settings = settings;
    out.push(entry);
  }
  return out;
}

/** The creation kinds, tolerantly (a record `kind` is sometimes the only cue). */
function creationKind(value: unknown): AgentRecordCreationKind | undefined {
  const raw = typeof value === 'string' ? value.trim().toLowerCase() : '';
  if (raw === 'equipment' || raw === 'instrument' || raw === 'device') return 'equipment';
  if (raw === 'material' || raw === 'reagent' || raw === 'chemical' || raw === 'cell_line') return 'material';
  if (raw === 'labware' || raw === 'plate' || raw === 'reservoir' || raw === 'tube' || raw === 'rack') return 'labware';
  return undefined;
}

/** `alsoPlace` — the explicit "put what you just created on the bench". */
export function parseAlsoPlace(raw: unknown): AgentAlsoPlace | undefined {
  const r = asRecord(raw);
  if (!r) return undefined;
  const surface = typeof r.surface === 'string' ? r.surface.trim().toLowerCase() : '';
  const slotId = typeof r.slotId === 'string' ? r.slotId.trim() : undefined;
  if (surface !== 'lawn' && surface !== 'slot' && !slotId) return undefined;
  const placement: AgentAlsoPlace = {};
  if (surface === 'lawn' || surface === 'slot') placement.surface = surface;
  else if (slotId) placement.surface = 'slot';
  if (slotId) placement.slotId = slotId;
  return placement;
}

/** True for the equipment spelling: `equipment:<kind>` (or `EQP-`/`EQC-` ids). */
function isEquipmentToken(token: unknown): boolean {
  return typeof token === 'string' && /^(equipment:|EQ[PC]-)/i.test(token);
}

/**
 * Map submit_suggestion tool arguments to an AgentResult. Defensive: even
 * though the schema constrains the shape, local models via vLLM may not always
 * conform, so every field is parsed tolerantly.
 */
export function parseSubmitSuggestionArgs(
  args: Record<string, unknown>,
  usage: { promptTokens: number; completionTokens: number },
  turns: number,
  toolCalls: number,
  /**
   * `namedEquipmentIds` are the instruments the USER named this turn (an
   * `[[equipment:EQP-…]]` mention). They are ground truth: if the draft references
   * an instrument as if it were labware, the named one wins.
   */
  options: { namedEquipmentIds?: string[]; namedEquipmentLabels?: Record<string, string> } = {},
): AgentResult {
  const events = parseEvents(args.events);
  const notes = Array.isArray(args.notes) ? args.notes.filter((n): n is string => typeof n === 'string') : [];
  const clarification = parseClarification(args.clarification);
  const clarificationRequests: AgentClarificationRequest[] = [
    ...parseClarificationRequests(args.clarificationRequests),
    ...(clarification ? [clarificationRequestFromLegacy(clarification)] : []),
  ];
  const rawLabwareAdditions = parseLabwareAdditions(args.labwareAdditions);
  const inferredLabwareRequirements = rawLabwareAdditions
    .map(labwareRequirementFromAddition)
    .filter((entry): entry is AgentLabwareRequirement => entry !== null);
  const labwareClarificationRequirement = labwareRequirementFromClarification(clarification, notes);
  const labwareAdditions = rawLabwareAdditions.filter((addition) => labwareRequirementFromAddition(addition) === null);
  // A misfiled equipment token must never reach labware minting (it would collapse
  // into `tubeset_24` via labwareRequirement.ts). Route it to the equipment field.
  const requestedLabwareRequirements = parseLabwareRequirements(args.labwareRequirements);
  const misfiledEquipment = requestedLabwareRequirements.filter((requirement) => isEquipmentToken(requirement.classCurie));
  const keptLabwareRequirements = requestedLabwareRequirements.filter((requirement) => !isEquipmentToken(requirement.classCurie));
  const labwareRequirements = [
    ...keptLabwareRequirements,
    ...inferredLabwareRequirements,
    ...(labwareClarificationRequirement ? [labwareClarificationRequirement] : []),
  ];
  // Equipment: what the model asked for directly, plus anything it misfiled into
  // labwareRequirements. `EQP-`/`EQC-` tokens keep their id; `equipment:<kind>`
  // keeps its kind spelling (the client derives the CL: class CURIE).
  const equipmentRequirements = [
    ...parseEquipmentRequirements(args.equipmentRequirements),
    ...misfiledEquipment.map((requirement): AgentEquipmentRequirement => {
      const entry: AgentEquipmentRequirement = {};
      if (isEquipmentToken(requirement.classCurie)) {
        if (/^EQ[PC]-/i.test(requirement.classCurie)) entry.recordId = requirement.classCurie;
        else entry.classCurie = requirement.classCurie;
      }
      if (requirement.handle) entry.handle = requirement.handle;
      if (requirement.reason) entry.reason = requirement.reason;
      return entry;
    }),
  ];

  // An instrument is never an event: convert a draft that references one from a
  // tube/transfer event into the placement channel, and say so (see
  // equipmentPlacementGate). Runs before the result is built so every downstream
  // consumer sees the corrected shape.
  const gated = gateEquipmentPlacementEvents(events as Array<{
    eventId?: string;
    event_type?: string;
    verb?: string;
    details?: Record<string, unknown>;
    notes?: string;
  }>, options);
  const acceptedEvents = gated.events as typeof events;
  // The instruments the user NAMED outrank a generic stand-in the draft reached for.
  const preferred = preferNamedEquipment(
    [...gated.equipmentRequirements, ...equipmentRequirements],
    options,
  );
  const allEquipmentRequirements = preferred.equipmentRequirements;
  const allNotes = [...notes, ...gated.notes, ...preferred.notes];

  const result: AgentResult = {
    success: true,
    events: acceptedEvents,
    notes: allNotes,
    unresolvedRefs: Array.isArray(args.unresolvedRefs) ? (args.unresolvedRefs as OntologyRefProposal[]) : [],
    usage: {
      ...usage,
      totalTokens: usage.promptTokens + usage.completionTokens,
      turns,
      toolCalls,
    },
  };
  if (!labwareClarificationRequirement && clarificationRequests.length > 0) {
    result.clarificationRequests = clarificationRequests;
    const legacyClarification = legacyClarificationFromRequests(clarificationRequests);
    if (legacyClarification) result.clarification = legacyClarification;
  }
  if (labwareAdditions.length > 0) result.labwareAdditions = labwareAdditions;
  if (labwareRequirements.length > 0) result.labwareRequirements = labwareRequirements;
  if (allEquipmentRequirements.length > 0) result.equipmentRequirements = allEquipmentRequirements;

  // A submission that proposes NOTHING must say so. Reported failure (2026-09-19):
  // the user answered the assistant's question, the model called agent_intent with
  // no usable fields, and the panel showed a bare "(no response)" — which reads as a
  // crash rather than "the model proposed nothing, here is what it sent".
  const proposedSomething =
    acceptedEvents.length > 0
    || allNotes.length > 0
    || labwareAdditions.length > 0
    || labwareRequirements.length > 0
    || allEquipmentRequirements.length > 0
    || clarificationRequests.length > 0
    || clarification !== undefined
    || labwareClarificationRequirement !== null;
  if (!proposedSomething) {
    const unknownKeys = Object.keys(args).filter((key) => !KNOWN_SUBMISSION_KEYS.has(key));
    const detail = unknownKeys.length > 0
      ? `Unrecognized fields: ${unknownKeys.join(', ')}. `
      : '';
    result.notes = [
      ...(result.notes ?? []),
      `The model called ${AGENT_INTENT_TOOL_NAME} but proposed nothing this turn. ${detail}`
      + 'Nothing was placed: answer it, or rephrase the request so it can emit a field.',
    ];
  }
  return result;
}
