import Fastify from "fastify";
import {createSignatureHandlers} from "../api/handlers/SignatureHandlers.js";
import {CredentialStore,hashPassword} from "../security/CredentialStore.js";
import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { gcVisualHarness } from "../contracts/gcVisualHarness.js";
import { AnalysisRunner } from "./analysisRunner.js";
import { AgentTaskRuntime } from "../agent-runtime/AgentTaskRuntime.js";
import { InteractionController } from "../agent-runtime/InteractionController.js";
import { join } from "node:path";
import { contentHash, object } from "../revisions/RecordRevisionService.js";
import {
  readWorkingStandardEvidence,
  stageWorkingStandardSave,
  standardSavePolicy,
} from "./GcStandardWorking.js";
import { readAnnotatedStandard } from "./GcAnnotatedStandard.js";
let f: Awaited<ReturnType<typeof gcVisualHarness>>,
  lastSavedRef: Record<string, unknown>;
beforeAll(async () => {
  f = await gcVisualHarness();
}, 180000);
afterAll(async () => f?.close());
function body(
  view: any,
  intent: Record<string, unknown>,
  requestId = crypto.randomUUID(),
) {
  const task = view.state.tasks.find(
    (t: any) => t.taskId === view.state.activeTaskId,
  );
  return {
    taskId: task.taskId,
    actionId: task.currentActionId,
    expectedRevision: view.state.revision,
    requestId,
    intent,
  };
}
async function operation(view: any, intent: Record<string, unknown>) {
  const r = await f.app.inject({
    method: "POST",
    url: "/api/agent/interactions/" + view.state.conversationId + "/operations",
    payload: body(view, intent),
  });
  expect(r.statusCode, r.body).toBe(200);
  return r.json();
}
async function evidence(view: any) {
  const r = await f.app.inject(
    "/api/agent/interactions/" +
      view.state.conversationId +
      "/working-analysis/evidence",
  );
  expect(r.statusCode, r.body).toBe(200);
  return r.json();
}
async function open() {
  const runtime = new AgentTaskRuntime(
      f.ctx,
      join(f.root, "var/ai-threads"),
      f.actor,
    ),
    state = await runtime.attach({
      binding: {
        endpoint: "event-editor",
        threadId: "standard-" + crypto.randomUUID(),
        scope: "RUN-GCA-TEST",
      },
    });
  const started = (
    await runtime.command(state.conversationId, {
      commandId: crypto.randomUUID(),
      expectedRevision: state.revision,
      command: {
        type: "start-task",
        requestId: crypto.randomUUID(),
        prompt: "Review this GC standard and compare my samples",
        context: {
          originRoute: "/runs/RUN-GCA-TEST",
          editorContext: { runId: "RUN-GCA-TEST" },
        },
      },
    })
  ).state;
  const response = await f.app.inject({
    method: "POST",
    url: "/api/runs/RUN-GCA-TEST/gc-review/open",
    payload: { conversationId: started.conversationId },
  });
  expect(response.statusCode, response.body).toBe(200);
  return response.json();
}
it("opens real standard evidence, tries integrations privately, adopts once and continues with its exact version", async () => {
  const view = await open(),
    baseline = (await f.ctx.store.list({ kind: "form-draft" })).length,
    calls = vi.spyOn(AnalysisRunner.prototype, "executeRun");
  try {
    const config = {
      standardSource: {
        source: { folder: { deviceId: "source", directoryKey: "SAMPLE-01.D" } },
      },
      samples: [],
    };
    const selected = await operation(view, {
      operation: "update-working-analysis",
      expectedVersion: 0,
      configuration: config,
    });
    const raw = await evidence(selected.view);
    expect(raw.traces).toHaveLength(1);
    expect(raw.traces[0].raw).toBe(true);
    expect(calls).not.toHaveBeenCalled();
    const controller = new InteractionController(f.ctx, f.taskRoot, f.actor),
      rawContext = await controller.chatContext(view.state.conversationId),
      tools = await controller.chatReadTools(
        view.state.conversationId,
        rawContext!,
      );
    const graph = await tools!.execute("inspect_working_gc", {
      source: "standard",
      section: "graph",
    });
    expect(object(graph).raw).toBe(true);
    expect(object(graph).sourceSampleCount).toBeGreaterThan(0);

    const first = await operation(selected.view, {
      operation: "analyze-working-samples",
      expectedVersion: selected.working.version,
    });
    const firstEvidence = await evidence(first.view);
    expect(firstEvidence.traces[0].peaks.length).toBeGreaterThan(0);
    const named = await operation(first.view, {
      operation: "identify-working-standard",
      expectedVersion: first.working.version,
      identification: {
        assignments: [
          {
            peak: firstEvidence.traces[0].peaks[0].peak,
            compoundRef: {
              kind: "ontology",
              id: "FAME-LOCAL:synthetic-a",
              namespace: "FAME-LOCAL",
              label: "Synthetic A",
            },
            assignmentState: "provisional",
            rtWindowMin: 0.15,
            evidence:
              "Scientist-supplied identity for this synthetic acquisition.",
          },
        ],
        unavailable: [
          {
            label: "Not resolved",
            reason: "Scientist-declared unresolved component.",
          },
        ],
      },
    });
    const producing = await f.ctx.store.get(
      first.working.selectedResults.__standard.measurementId,
    );
    const method = await f.ctx.store.get(
      object(object(producing!.payload).gcMethodRef).id,
    );
    expect(
      object(object(method!.payload).analysis).compound_assignments ?? [],
    ).toHaveLength(0);
    const draft = await evidence(named.view);
    expect(draft.standardReview.draft.assignments).toHaveLength(1);
    expect(
      await f.ctx.store.list({ kind: "gc-annotated-standard" }),
    ).toHaveLength(1);
    expect((await f.ctx.store.list({ kind: "form-draft" })).length).toBe(
      baseline,
    );
    const changed = structuredClone(named.working.configuration);
    changed.standardSource.parameters.peak_width_s = 10;
    changed.standardSource.parameters.manual_splits = [{ at_min: 1 }];
    const settings = await operation(named.view, {
      operation: "update-working-analysis",
      expectedVersion: named.working.version,
      configuration: changed,
    });
    const second = await operation(settings.view, {
      operation: "analyze-working-samples",
      expectedVersion: settings.working.version,
      rerun: true,
    });
    const current = await evidence(second.view);
    expect(current.standardReview.draft.assignments).toHaveLength(0);
    expect(calls).toHaveBeenCalledTimes(2);
    expect((await f.ctx.store.list({ kind: "form-draft" })).length).toBe(
      baseline,
    );
    const renamed = await operation(second.view, {
      operation: "identify-working-standard",
      expectedVersion: second.working.version,
      identification: {
        assignments: [
          {
            peak: current.traces[0].peaks[0].peak,
            compoundRef: {
              kind: "ontology",
              id: "FAME-LOCAL:synthetic-a",
              namespace: "FAME-LOCAL",
              label: "C1:0 Synthetic A",
            },
            assignmentState: "verified",
            rtWindowMin: 0.15,
          },
        ],
        unassignedReason:
          "Other features remain unresolved in this synthetic standard.",
      },
    });
    const final = await evidence(renamed.view),
      request = body(renamed.view, {
        operation: "save-working-standard",
        workingSessionId: renamed.working.id,
        expectedVersion: renamed.working.version,
        evidenceHash: final.evidenceHash,
        acknowledgement:{decisionHash:contentHash((await f.ctx.store.get(renamed.working.id))!.payload)},
      });
    delete (request as any).requestId;
    const compiled = await f.app.inject({
      method: "POST",
      url: "/api/agent/interactions/" + view.state.conversationId + "/compile",
      payload: request,
    });
    expect(compiled.statusCode, compiled.body).toBe(200);
    const review = compiled.json();
    expect(
      review.compiled.canAccept,
      JSON.stringify(review.compiled.diagnostics),
    ).toBe(true);
    expect(review.compiled.result.scientificReview.evidenceHash).toBe(
      final.evidenceHash,
    );
    const ref = {
      draftId: review.compiled.draftId,
      revision: review.compiled.revision,
      reviewHash: review.compiled.reviewHash,
    };
    const owner = body(review.view, {});
    delete (owner as any).intent;
    delete (owner as any).requestId;
    const accepted = await f.app.inject({
      method: "POST",
      url: "/api/agent/interactions/" + view.state.conversationId + "/save",
      payload: { ...owner, review: ref },
    });
    expect(accepted.statusCode, accepted.body).toBe(200);
    const saved = await readAnnotatedStandard(
      f.ctx,
      f.actor,
      review.compiled.result.annotatedStandardRef,
    );
    expect(saved.payload.assignments).toHaveLength(1);
    expect(saved.payload.parameters).toEqual(changed.standardSource.parameters);
    expect(calls).toHaveBeenCalledTimes(2);
    const nativeReceipt = await f.ctx.store.get(ref.draftId);
    expect(object(nativeReceipt!.payload).status).toBe("accepted");
    const currentOwner = body(review.view, {}),
      context = await f.app.inject(
        "/api/agent/interactions/" +
          view.state.conversationId +
          "/continuation?" +
          new URLSearchParams({
            taskId: currentOwner.taskId,
            actionId: currentOwner.actionId,
          }),
      );
    expect(context.statusCode, context.body).toBe(200);
    const continuation = context.json(),
      destination = continuation.lifecycle.destinations.find(
        (d: any) => d.id === "compare-multiple-samples",
      );
    expect(destination.status).toBe("ready");
    const continued = await f.app.inject({
      method: "POST",
      url:
        "/api/agent/interactions/" + view.state.conversationId + "/transition",
      payload: {
        taskId: currentOwner.taskId,
        sourceActionId: currentOwner.actionId,
        expectedRevision: accepted.json().state.revision,
        commandId: "exact-standard-continuation",
        transitionId: "compare-multiple-samples",
        contractHash: continuation.lifecycle.contractHash,
        evidenceHash: destination.evidenceHash,
        disposition: "keep-working-values",
      },
    });
    expect(continued.statusCode, continued.body).toBe(200);
    const consumer = continued
      .json()
      .state.tasks.find((t: any) => t.taskId === currentOwner.taskId);
    expect(consumer.prompt).toBe(
      "Review this GC standard and compare my samples",
    );
    expect(
      consumer.actions.find(
        (a: any) => a.actionId === consumer.currentActionId,
      ),
    ).toMatchObject({
      adapterId: "gc-analysis",
      workingValues: { fields: { "analysis.annotatedStandardRef": saved.ref } },
    });
    expect((await f.ctx.store.list({ kind: "form-draft" })).length).toBe(
      baseline + 1,
    );
    expect(calls).toHaveBeenCalledTimes(2);
    lastSavedRef = saved.ref;
    const old = await readAnnotatedStandard(
      f.ctx,
      f.actor,
      f.standard.annotatedStandardRef,
    );
    expect(old.ref).toEqual(f.standard.annotatedStandardRef);
  } finally {
    calls.mockRestore();
  }
}, 300000);

it("reuses an accepted standard version for viewing, keeps working changes private, and enforces version and policy at Save", async () => {
  const view = await open(),
    baseline = (await f.ctx.store.list({ kind: "form-draft" })).length,
    base = await readAnnotatedStandard(f.ctx, f.actor, lastSavedRef),
    calls = vi.spyOn(AnalysisRunner.prototype, "executeRun");
  try {
    const configured = await operation(view, {
      operation: "update-working-analysis",
      expectedVersion: 0,
      configuration: {
        samples: [],
        standardSource: {
          source: {
            measurementId: base.payload.sources.measurement.id,
            analysisRunId: base.payload.sources.integration.id,
          },
        },
        review: { baseStandardRef: base.ref },
      },
    });
    expect(configured.working.selectedResults).toEqual({});
    expect(configured.working.jobs).toEqual({});
    const initial = await evidence(configured.view);
    expect(initial.standardReview.editable).toBe(true);
    const changedSettings = structuredClone(configured.working);
    changedSettings.configuration.standardSource.parameters.peak_width_s += 1;
    expect((await readWorkingStandardEvidence(f.ctx, f.actor, changedSettings)).standardReview.editable).toBe(false);
    const intent = {
      operation: "identify-working-standard",
      expectedVersion: configured.working.version,
      identification: {
        assignmentChanges: [
          {
            peak: sourcePeak(initial.standardReview.draft.assignments[0]),
            assignmentState: "provisional",
          },
        ],
      },
    };
    const request = body(configured.view, intent, "same-private-edit"),
      post = () =>
        f.app.inject({
          method: "POST",
          url:
            "/api/agent/interactions/" +
            view.state.conversationId +
            "/operations",
          payload: request,
        });
    const first = await post(),
      retry = await post();
    expect(first.statusCode, first.body).toBe(200);
    expect(retry.statusCode, retry.body).toBe(200);
    expect(retry.json().working.version).toBe(first.json().working.version);
    expect((await f.ctx.store.list({ kind: "form-draft" })).length).toBe(
      baseline,
    );
    const working = first.json().working,
      current = await evidence(first.json().view),
      save = {
        operation: "save-working-standard",
        workingSessionId: working.id,
        expectedVersion: working.version,
        evidenceHash: current.evidenceHash,
        requestId: "no-write-preview",
      };
    const before = contentHash(await f.ctx.store.list());
    await expect(
      stageWorkingStandardSave(
        f.ctx,
        f.actor,
        { ...save, evidenceHash: initial.evidenceHash },
        () => new Date().toISOString(),
      ),
    ).rejects.toThrow(/changed/);
    expect(contentHash(await f.ctx.store.list())).toBe(before);
    const bundle = f.ctx.policyBundleService.getBundle("POL-REGULATED")!,
      settings = structuredClone(bundle.settings);
    try {
      bundle.settings.operationConsent!.scientificCommitment = "deny";
      const policy = await standardSavePolicy(f.ctx, f.actor, working);
      expect(policy.canSave).toBe(false);
      await expect(
        stageWorkingStandardSave(f.ctx, f.actor, save, () =>
          new Date().toISOString(),
        ),
      ).rejects.toThrow(/deny|blocked/);
      expect(contentHash(await f.ctx.store.list())).toBe(before);
    } finally {
      bundle.settings = settings;
    }
    const real = f.ctx.authorizationService.canAccess.bind(
        f.ctx.authorizationService,
      ),
      auth = vi.spyOn(f.ctx.authorizationService, "canAccess");
    auth.mockImplementation(async (actor, action, record, ...rest) =>
      action === "quality-review"
        ? false
        : real(actor, action, record, ...rest),
    );
    try {
      expect((await standardSavePolicy(f.ctx, f.actor, working)).canSave).toBe(
        false,
      );
    } finally {
      auth.mockRestore();
    }
    expect(
      (await readAnnotatedStandard(f.ctx, f.actor, base.ref)).payload
        .assignmentHash,
    ).toBe(base.payload.assignmentHash);
    expect(calls).not.toHaveBeenCalled();
    const controller = new InteractionController(
        f.ctx,
        join(f.root, "var/ai-threads"),
        f.actor,
      ),
      context = await controller.chatContext(view.state.conversationId);
    expect(context?.standardReview).toBeDefined();
    const request2 = body(first.json().view, {
      operation: "save-working-standard",
      workingSessionId: working.id,
      expectedVersion: working.version,
      evidenceHash: current.evidenceHash,
      acknowledgement:{decisionHash:contentHash((await f.ctx.store.get(working.id))!.payload)},
    });
    delete (request2 as any).requestId;
    const compiled2 = await f.app.inject({
      method: "POST",
      url: "/api/agent/interactions/" + view.state.conversationId + "/compile",
      payload: request2,
    });
    expect(compiled2.statusCode, compiled2.body).toBe(200);
    const final = compiled2.json();
    expect(
      final.compiled.canAccept,
      JSON.stringify(final.compiled.diagnostics),
    ).toBe(true);
    const owner = body(final.view, {});
    delete (owner as any).requestId;
    delete (owner as any).intent;
    const accepted = await f.app.inject({
      method: "POST",
      url: "/api/agent/interactions/" + view.state.conversationId + "/save",
      payload: {
        ...owner,
        review: {
          draftId: final.compiled.draftId,
          revision: final.compiled.revision,
          reviewHash: final.compiled.reviewHash,
        },
      },
    });
    expect(accepted.statusCode, accepted.body).toBe(200);
    const frozen = await readAnnotatedStandard(f.ctx, f.actor, base.ref),
      revised = await readAnnotatedStandard(
        f.ctx,
        f.actor,
        final.compiled.result.annotatedStandardRef,
      );
    expect(frozen.payload.assignmentHash).toBe(base.payload.assignmentHash);
    expect(frozen.payload.assignments[0].assignment_state).toBe("verified");
    expect(revised.payload.assignments[0].assignment_state).toBe("provisional");
    expect(calls).not.toHaveBeenCalled();
  } finally {
    calls.mockRestore();
  }
}, 240000);
function sourcePeak(a: any) {
  return Number(a.provenance.source_peak_label);
}

it("binds required standard signatures to the exact retained identities and never treats its storage receipt as acknowledgement",async()=>{
 const bundle=f.ctx.policyBundleService.getBundle('POL-REGULATED')!,before=structuredClone(bundle.settings),credentials=new CredentialStore(f.root+'/standard-private-auth');await credentials.setVerifier(f.actor,hashPassword('synthetic-standard-password'));
 const signatures=Fastify();signatures.post('/signatures',createSignatureHandlers({store:f.ctx.store,credentialStore:credentials,identityService:f.ctx.localIdentityService!,authorizationService:f.ctx.authorizationService}).mintSignature);
 try{
  bundle.settings.operationConsent!.scientificCommitments=[{id:'standard-signoff',component:'gc-review',operation:'save-working-standard',reason:'Sign the exact adopted standard identities.',signature:{action:'approved',statement:'I approve these standard identities and stated limitations.'}}];
  const view=await open(),base=await readAnnotatedStandard(f.ctx,f.actor,f.standard.annotatedStandardRef),configured=await operation(view,{operation:'update-working-analysis',expectedVersion:0,configuration:{samples:[],standardSource:{source:{measurementId:base.payload.sources.measurement.id,analysisRunId:base.payload.sources.integration.id}},review:{baseStandardRef:base.ref}}}),analyzed=await operation(configured.view,{operation:'analyze-working-samples',expectedVersion:configured.working.version}),shown=await evidence(analyzed.view);
  const intent={operation:'save-working-standard',workingSessionId:analyzed.working.id,expectedVersion:analyzed.working.version,evidenceHash:shown.evidenceHash},request:any=body(analyzed.view,intent);delete request.requestId;
  const preview=await f.app.inject({method:'POST',url:'/api/agent/interactions/'+view.state.conversationId+'/compile',payload:request});expect(preview.statusCode,preview.body).toBe(200);const compiled=preview.json();expect(compiled.compiled.canAccept,JSON.stringify(compiled.compiled.diagnostics)).toBe(true);
  const owner:any=body(compiled.view,{});delete owner.intent;delete owner.requestId;const refused=await f.app.inject({method:'POST',url:'/api/agent/interactions/'+view.state.conversationId+'/save',payload:{...owner,review:{draftId:compiled.compiled.draftId,revision:compiled.compiled.revision,reviewHash:compiled.compiled.reviewHash}}});expect(refused.statusCode).toBeGreaterThanOrEqual(400);expect(refused.body).toContain('Confirm the exact scientific standard');
  const fresh=await f.app.inject('/api/agent/chat-tasks/'+view.state.conversationId),next:any=body(fresh.json(),{});delete next.intent;delete next.requestId;const discarded=await f.app.inject({method:'POST',url:'/api/agent/interactions/'+view.state.conversationId+'/reject',payload:{...next,workingValues:{}}});expect(discarded.statusCode,discarded.body).toBe(200);
  const signed=await signatures.inject({method:'POST',url:'/signatures',payload:{subject:{recordId:analyzed.working.id},expectedContentHash:compiled.compiled.result.scientificReview.decisionHash,action:'approved',statement:'I approve these standard identities and stated limitations.',password:'synthetic-standard-password'}});expect(signed.statusCode,signed.body).toBe(200);
  const save:any=body(discarded.json(),{...intent,acknowledgement:{decisionHash:compiled.compiled.result.scientificReview.decisionHash},signatureRefs:[signed.json().signatureId]});delete save.requestId;
  const final=await f.app.inject({method:'POST',url:'/api/agent/interactions/'+view.state.conversationId+'/compile',payload:save});expect(final.statusCode,final.body).toBe(200);const review=final.json();expect(review.compiled.canAccept,JSON.stringify(review.compiled.diagnostics)).toBe(true);
  const acceptance:any=body(review.view,{});delete acceptance.intent;delete acceptance.requestId;
  const saved=await f.app.inject({method:'POST',url:'/api/agent/interactions/'+view.state.conversationId+'/save',payload:{...acceptance,review:{draftId:review.compiled.draftId,revision:review.compiled.revision,reviewHash:review.compiled.reviewHash}}});expect(saved.statusCode,saved.body).toBe(200);
  const standard=await readAnnotatedStandard(f.ctx,f.actor,review.compiled.result.annotatedStandardRef);expect(standard.payload.adoption?.signatureRefs).toEqual([signed.json().signatureId]);expect(standard.payload.adoption?.workingRevisionRef).toBeTruthy();expect(JSON.stringify(standard.payload)).not.toContain('synthetic-standard-password');
 }finally{bundle.settings=before;await signatures.close()}
},180000);
