import type { AppContext } from '../server.js'
import type { RecordEnvelope } from '../types/RecordEnvelope.js'
import { object } from '../revisions/RecordRevisionService.js'
import { evaluateRunStartGate } from '../readiness/RunStartGateService.js'
import { buildReadinessReport } from '../readiness/ReadinessReportService.js'
import { applies, problem } from './PolicyBook.js'
import { purposes, type Control, type Rule } from './WorkspaceTypes.js'

export function resolveRunPolicy(ctx: AppContext, run: RecordEnvelope, rules: Rule[], requested?: unknown) {
  const scoped = rules.filter((r): r is Control => r.type === 'control' && applies(run, r.project))
  const saved = object(run.payload).intendedUse
  if (saved && requested && requested !== saved) throw problem('Use the intended use saved on the plan.')
  const purpose = saved || requested
  if (
    (purpose !== undefined && !purposes.some((p) => p === purpose)) ||
    (!purpose && scoped.some((r) => r.purpose !== '*'))
  )
    throw problem('Select an intended use before starting this run.', 422)
  const baseline = ctx.appConfig?.lab?.policyBundleId ?? 'POL-SANDBOX'
  const matches = scoped.filter((r) => r.purpose === '*' || r.purpose === purpose)
  const bundles = [...new Set([baseline, ...matches.map((r) => r.bundle)])]
  return { purpose, baseline, bundles, requiresPlan: matches.length > 0 }
}

export async function checkRun(ctx: AppContext, planId: string, bundles: string[]) {
  const report = await buildReadinessReport(planId, ctx.store, { requireIndependentSignatures: bundles.some(id => ctx.policyBundleService.resolveSettings(id).requireVerifiedSessionIdentity === 'deny') })
  const gates = bundles.map((id) => {
    if (!ctx.policyBundleService.getBundle(id)) throw problem('Missing readiness policy ' + id, 422)
    return evaluateRunStartGate(report, ctx.policyBundleService.resolveSettings(id))
  })
  return {
    decision: gates.some((g) => g.decision === 'deny')
      ? 'deny'
      : gates.some((g) => g.decision === 'confirm')
        ? 'confirm'
        : 'allow',
    findings: gates.flatMap((g) => g.findings),
    confirmationRequired: [...new Set(gates.flatMap((g) => g.confirmationRequired))],
  }
}
