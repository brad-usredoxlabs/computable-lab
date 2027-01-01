import { describe, expect, it } from 'vitest';
import {
  COMPILE_EVENT_GRAPH_DRAFT_TOOL_DEF,
  COMPILE_EVENT_GRAPH_DRAFT_TOOL_NAME,
  parseSubmitSuggestionArgs,
  SUBMIT_SUGGESTION_TOOL_DEF,
  AGENT_INTENT_TOOL_NAME,
  AGENT_INTENT_TOOL_DEF,
  parseAgentIntentArgs,
} from './submitSuggestionTool.js';

const USAGE = { promptTokens: 10, completionTokens: 20 };

describe('parseSubmitSuggestionArgs', () => {
  it('parses events with a CURIE material into a grounded proposal', () => {
    const r = parseSubmitSuggestionArgs(
      {
        events: [
          {
            verb: 'add_material',
            details: { volume_uL: 10 },
            materials: [{ slot: 'reagent', ref: { curie: 'CHEBI:5001' } }],
          },
        ],
        notes: ['ok'],
      },
      USAGE,
      2,
      3,
    );
    expect(r.success).toBe(true);
    expect(r.events).toHaveLength(1);
    const ev = r.events![0]!;
    expect(ev.verb).toBe('add_material');
    expect(ev.materials).toEqual([{ slot: 'reagent', ref: { curie: 'CHEBI:5001' } }]);
    expect(ev.provenance.actor).toBe('ai-agent');
    expect(ev.eventId).toBeTruthy();
    expect(r.notes).toEqual(['ok']);
    expect(r.usage?.totalTokens).toBe(30);
    expect(r.usage?.turns).toBe(2);
  });

  it('parses the mint variant for an ungrounded material', () => {
    const r = parseSubmitSuggestionArgs(
      {
        events: [
          { verb: 'add_material', materials: [{ ref: { mint: { label: 'HepG2', domain: 'cell_line' } } }] },
        ],
      },
      USAGE,
      1,
      1,
    );
    expect(r.events![0]!.materials).toEqual([{ ref: { mint: { label: 'HepG2', domain: 'cell_line' } } }]);
  });

  it('preserves material roles, counts, and component concentrations', () => {
    const r = parseSubmitSuggestionArgs(
      {
        events: [
          {
            verb: 'add_material',
            materials: [
              { role: 'cells', count: 10000, ref: { curie: 'mesh:D056945' } },
              { role: 'buffer_component', ref: { curie: 'XCO:0000988' } },
              { role: 'additive', concentration: { value: 10, unit: '%', basis: 'volume_fraction' }, ref: { curie: 'MSIO:0000017' } },
            ],
          },
        ],
      },
      USAGE,
      1,
      1,
    );

    expect(r.events![0]!.materials).toEqual([
      { role: 'cells', count: 10000, ref: { curie: 'mesh:D056945' } },
      { role: 'buffer_component', ref: { curie: 'XCO:0000988' } },
      { role: 'additive', concentration: { value: 10, unit: '%', basis: 'volume_fraction' }, ref: { curie: 'MSIO:0000017' } },
    ]);
  });

  it('captures a clarification with no events', () => {
    const r = parseSubmitSuggestionArgs(
      {
        clarification: {
          prompt: 'Which fenofibrate form?',
          entityType: 'material',
          options: [{ id: 'a', label: 'acid' }, { id: 'b', label: 'ester', snippet: 'CHEBI:…' }],
        },
      },
      USAGE,
      1,
      0,
    );
    expect(r.success).toBe(true);
    expect(r.events).toEqual([]);
    expect(r.clarification?.options).toHaveLength(2);
    expect(r.clarification?.prompt).toContain('fenofibrate');
  });

  it('captures multiple typed clarification requests', () => {
    const r = parseSubmitSuggestionArgs(
      {
        clarificationRequests: [
          {
            id: 'cells',
            kind: 'material',
            prompt: 'Which HepG2 cells should be used?',
            menuProvider: '/m',
            query: 'HepG2',
            options: [
              { id: 'MAT-HEPG2', label: 'HepG2 working culture', source: 'local' },
              { id: 'CLO:0003704', label: 'Hep G2 cell', source: 'ontology' },
            ],
          },
          {
            id: 'plate',
            kind: 'labware',
            prompt: 'Which 96-well plate?',
            menuProvider: '/l',
            options: [{ id: 'plate-1', label: 'Assay plate' }],
          },
        ],
      },
      USAGE,
      1,
      0,
    );
    expect(r.clarificationRequests).toHaveLength(2);
    expect(r.clarificationRequests?.[0]).toMatchObject({ id: 'cells', kind: 'material', menuProvider: '/m' });
    expect(r.clarification?.prompt).toContain('HepG2');
  });

  it('parses labwareAdditions', () => {
    const r = parseSubmitSuggestionArgs(
      { labwareAdditions: [{ recordId: 'LW-1', reason: 'needed' }, { reason: 'no id' }] },
      USAGE,
      1,
      0,
    );
    expect(r.labwareAdditions).toEqual([{ recordId: 'LW-1', reason: 'needed' }]);
  });

  it('parses generic labwareRequirements', () => {
    const r = parseSubmitSuggestionArgs(
      {
        labwareRequirements: [
          {
            classCurie: 'CL:96_well_plate',
            handle: 'plate1',
            deckSlot: 'B2',
            specificity: 'generic',
            constraints: ['CL:black'],
          },
          { deckSlot: 'C2' },
        ],
      },
      USAGE,
      1,
      0,
    );
    expect(r.labwareRequirements).toEqual([
      {
        classCurie: 'CL:96_well_plate',
        handle: 'plate1',
        deckSlot: 'B2',
        specificity: 'generic',
        constraints: ['CL:black'],
      },
    ]);
  });

  it('coerces invented labware additions into generic requirements', () => {
    const r = parseSubmitSuggestionArgs(
      {
        labwareAdditions: [
          { recordId: 'LBW-96-black-low-binding-plate', reason: 'all black low-binding 96 well plate in slot B2' },
          { recordId: 'LW-1', reason: 'existing concrete labware' },
        ],
      },
      USAGE,
      1,
      0,
    );

    expect(r.labwareRequirements).toEqual([
      {
        classCurie: 'CL:96_well_plate',
        deckSlot: 'B2',
        reason: 'all black low-binding 96 well plate in slot B2',
        specificity: 'constrained',
        constraints: ['CL:black', 'CL:low_binding'],
      },
    ]);
    expect(r.labwareAdditions).toEqual([{ recordId: 'LW-1', reason: 'existing concrete labware' }]);
  });

  it('coerces over-specific labware clarifications into generic requirements when the class is inferable', () => {
    const r = parseSubmitSuggestionArgs(
      {
        notes: ['Proposing to add a 96-well plate to deck slot B2 as requested.'],
        clarification: {
          prompt: 'Which 96-well plate type should be placed in slot B2?',
          entityType: 'labware',
          options: [
            { id: 'a', label: 'Black clear-bottom 96-well plate', snippet: 'CL:96_well_plate, CL:black' },
            { id: 'b', label: 'Clear flat-bottom 96-well plate', snippet: 'CL:96_well_plate, CL:clear' },
          ],
        },
      },
      USAGE,
      1,
      0,
    );

    expect(r.clarification).toBeUndefined();
    expect(r.labwareRequirements).toEqual([
      {
        classCurie: 'CL:96_well_plate',
        deckSlot: 'B2',
        reason: 'Proposing to add a 96-well plate to deck slot B2 as requested.',
        specificity: 'generic',
      },
    ]);
  });

  it('degrades gracefully on malformed input', () => {
    const r = parseSubmitSuggestionArgs(
      { events: 'not-an-array', materials: 42, clarification: { prompt: 'x' } },
      USAGE,
      1,
      0,
    );
    expect(r.success).toBe(true);
    expect(r.events).toEqual([]);
    expect(r.clarification).toBeUndefined(); // missing options/entityType
  });

  it('skips events without a verb and ignores invalid material refs', () => {
    const r = parseSubmitSuggestionArgs(
      {
        events: [
          { details: {} }, // no verb → skipped
          { verb: 'transfer', materials: [{ ref: {} }, { ref: { curie: '' } }, { ref: { curie: 'CHEBI:1' } }] },
        ],
      },
      USAGE,
      1,
      0,
    );
    expect(r.events).toHaveLength(1);
    expect(r.events![0]!.materials).toEqual([{ ref: { curie: 'CHEBI:1' } }]);
  });

  it('exposes well-formed terminal tool definitions', () => {
    expect(SUBMIT_SUGGESTION_TOOL_DEF.type).toBe('function');
    expect(SUBMIT_SUGGESTION_TOOL_DEF.function.name).toBe('submit_suggestion');
    expect(SUBMIT_SUGGESTION_TOOL_DEF.function.parameters).toHaveProperty('properties.events');
    expect(SUBMIT_SUGGESTION_TOOL_DEF.function.parameters).toHaveProperty('properties.labwareRequirements');
    expect(COMPILE_EVENT_GRAPH_DRAFT_TOOL_DEF.type).toBe('function');
    expect(COMPILE_EVENT_GRAPH_DRAFT_TOOL_DEF.function.name).toBe(COMPILE_EVENT_GRAPH_DRAFT_TOOL_NAME);
    expect(COMPILE_EVENT_GRAPH_DRAFT_TOOL_DEF.function.parameters).toBe(SUBMIT_SUGGESTION_TOOL_DEF.function.parameters);
    expect(AGENT_INTENT_TOOL_DEF.function.name).toBe(AGENT_INTENT_TOOL_NAME);
  });
});

describe('agent_intent — the constrained emission menu', () => {
  it('exposes a single forced tool with a seven-intent menu (event_graph | deck_layout | create_record | protocol_edit | workspace_action | compose_workstate | compose_analysis)', () => {
    const params = AGENT_INTENT_TOOL_DEF.function.parameters;
    expect(params).toHaveProperty('required', ['intent']);
    const props = (params as { properties: Record<string, { type?: string; enum?: string[] }> }).properties;
    expect(props.intent?.type).toBe('string');
    // Third intent added 2026-09-20: authoring records (equipment/material/labware) is
    // an ACT with its own review, not a field hidden inside event_graph.
    // Fourth intent added PROTO-AI-7: protocol_edit proposes an ops envelope against
    // the attached protocol; it validates against the registered schema and writes
    // NOTHING (propose-never-write is structural).
    // Fifth intent added PB-CH-1: workspace_action proposes a focus/open-surface
    // envelope; the SERVER compiles it (terms -> refs via spine + surface
    // registry) and only a resolved, Ajv-revalidated action emits. Invented ids
    // are rejected; nothing is written.
    // Sixth intent added PB-CH-4: compose_workstate proposes the workspace TABS
    // via the workstate envelope; the orchestrator emits the intent VERBATIM as a
    // workstate_proposal event and the drafts compile endpoint (Ajv + canAccept)
    // is the trust boundary. Nothing is written.
    // Seventh intent added PB-CH-5 (DELIBERATE golden diff): compose_analysis
    // proposes an analysis composition; the orchestrator emits the envelope
    // VERBATIM as an analysis_proposal event and the drafts compile endpoint
    // (Ajv + canAccept) is the trust boundary. Accept stages at most a QUEUED
    // run; nothing executes, nothing promotes, nothing writes before Accept.
    // Eighth intent added PB-CH-8 (DELIBERATE golden diff): query_workstate_history
    // asks the ledger for stored workstate history — VERBS AND TERMS ONLY via
    // `ledgerQuery`; the SERVER supplies the time anchor from its own audit
    // clock and answers honestly (found with capturedAt disclosure, or "no
    // workstate history exists for that time"). It reads; it writes nothing.
    // QMS7-7 (DELIBERATE golden diff): compose_record_draft — the record proposal
    // rides the ONE forced tool; POST /api/drafts/compile remains the trust boundary.
    // MATRES-RECV (OQ-2 RATIFIED, DELIBERATE golden diff): compose_receiving — the
    // elicited receiving attestation (case 4 retrospective chat) rides the SAME one
    // forced tool (the one-tool lock is about the TOOL, never a frozen enum); the
    // 'receiving' draft adapter (config/drafting/adapters.yaml, DATA) remains the
    // trust boundary. No second forced tool, no clarification-panel affordance.
    // MATRES-CHAIN (OQ-3(a) RATIFIED, DELIBERATE golden diff): compose_execute_chain
    // — the elicited execute-chain attestation (case 3' "make 1 mL, 10x100uL
    // aliquots") rides the SAME one forced tool; the 'chain' draft adapter remains
    // the trust boundary. Still ONE forced tool.
    expect(props.intent?.enum).toEqual(['event_graph', 'deck_layout', 'create_record', 'event_edit', 'protocol_edit', 'workspace_action', 'run_execution', 'gc_review', 'protocol_method', 'compose_workstate', 'compose_analysis', 'query_workstate_history', 'event_shorthand', 'compose_record_draft', 'compose_receiving', 'compose_execute_chain', 'answer']);
    // deck_layout args
    expect(props.variantId?.type).toBe('string');
    // event_graph args carried over from the draft tool
    expect(props.events).toBeDefined();
    expect(props.labwareRequirements).toBeDefined();
    expect(props.labwareAdditions).toBeDefined();
  });

  it('parses an event_graph intent', () => {
    expect(parseAgentIntentArgs({ intent: 'event_graph', events: [] })).toEqual({ intent: 'event_graph' });
  });

  it('parses a deck_layout intent with platform + variant', () => {
    expect(parseAgentIntentArgs({ intent: 'deck_layout', platformId: 'manual', variantId: 'manual_freeform' }))
      .toEqual({ intent: 'deck_layout', platformId: 'manual', variantId: 'manual_freeform' });
  });

  it('trims the deck args and ignores stray whitespace', () => {
    expect(parseAgentIntentArgs({ intent: 'deck_layout', variantId: '  manual_freeform  ' }))
      .toEqual({ intent: 'deck_layout', variantId: 'manual_freeform' });
  });

  it('reports unknown intent and rejects non-string platform/variant', () => {
    expect(parseAgentIntentArgs({ intent: 'explode_the_lab', variantId: 7 })).toEqual({ intent: 'unknown' });
  });
  it('tool schema declares a text property with string type, minLength, maxLength, and description', () => {
    const props = (AGENT_INTENT_TOOL_DEF.function.parameters as { properties: Record<string, any> }).properties;
    expect(props.text).toBeDefined();
    expect(props.text.type).toBe('string');
    expect(props.text.minLength).toBe(1);
    expect(typeof props.text.maxLength).toBe('number');
    expect(props.text.maxLength).toBeGreaterThan(10);
    expect(typeof props.text.description).toBe('string');
  });

  it('parses answer intent with text retained verbatim', () => {
    const result = parseAgentIntentArgs({
      intent: 'answer',
      text: 'This sequences workspace tracks sequence records and their runs.',
    });
    expect(result.intent).toBe('answer');
    expect(result.text).toBe('This sequences workspace tracks sequence records and their runs.');
  });

  it('rejects answer intent without text — falls to unknown', () => {
    const result = parseAgentIntentArgs({ intent: 'answer' });
    expect(result.intent).toBe('unknown');
  });

  it('rejects answer intent with whitespace-only text — falls to unknown', () => {
    const result = parseAgentIntentArgs({ intent: 'answer', text: '   ' });
    expect(result.intent).toBe('unknown');
  });

  it('unknown intents parse as unknown regardless of extra fields', () => {
    expect(parseAgentIntentArgs({ intent: 'nonexistent' }).intent).toBe('unknown');
  });
});

it('forwards a native protocol method intent verbatim for compiler review',()=>{
 const protocolMethod={operation:'publish-method',runId:'RUN-one',sourceId:'LPR-one',title:'Reviewed method',rationale:'Reuse',roleAssignments:[]};
 const result=parseAgentIntentArgs({intent:'protocol_method',protocolMethod},USAGE,1,2);expect(result.intent).toBe('protocol_method');expect(result.protocolMethod).toEqual(protocolMethod);
});

it('keeps an execution observation as native intent without fabricating actual results',()=>{
 const runExecution={operation:'record-outcome',runId:'RUN-one',attemptId:'EXR-one',eventId:'PEV-one',state:'completed',observedAt:'2026-11-20T13:00:00Z',reason:'Observed at the bench'};
 expect(parseAgentIntentArgs({intent:'run_execution',runExecution},USAGE,1,2).runExecution).toEqual(runExecution);
});
