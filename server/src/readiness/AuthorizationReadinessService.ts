export interface AuthorizationScope {
  equipmentIds?: string[]
  equipmentClassIds?: string[]
  verbIds?: string[]
  methodIds?: string[]
}

export interface TrainingGap {
  requirementId: string
  trainingMaterialId: string
  trainingMaterialLabel?: string
  reason: 'missing' | 'expired' | 'failed' | 'self_signed'
}

/** Plan 4 (M2.3): optional regulated-posture inputs for the readiness check.
 *  Absent options => zero-friction behaviour is unchanged (POL-SANDBOX). */
export interface AuthorizationReadinessOptions {
  /** True when the active bundle denies header-spoofed identity (regulated).
 *  Empirical competency claims then require an independent signature. */
  requireIndependentSignatures?: boolean
}

export interface AuthorizationReadiness {
  personId: string
  status: 'authorized' | 'expired' | 'suspended' | 'no_authorization' | 'training_gap'
  matchingAuthorizations: Array<{
    id: string
    status: string
    effectiveAt: string
    expiresAt?: string
    supervisedOnly: boolean
  }>
  trainingGaps: TrainingGap[]
}

export async function checkAuthorization(
  personId: string,
  scope: AuthorizationScope,
  store: { list: (opts: { kind: string }) => Promise<any[]> },
  options: AuthorizationReadinessOptions = {},
): Promise<AuthorizationReadiness> {
  const now = Date.now()
  const allAuths = await store.list({ kind: 'competency-authorization' })
  const personAuths = allAuths.filter((a) => a.payload?.personRef?.id === personId)

  const matchingAuths = personAuths.filter((auth) => {
    const authScope = auth.payload?.scope || {}
    const scopeEmpty = !scope.equipmentIds && !scope.equipmentClassIds && !scope.verbIds && !scope.methodIds
    if (scopeEmpty) return true
    const authEquipRefs = authScope.equipmentRefs || []
    const authClassRefs = authScope.equipmentClassRefs || []
    const authVerbRefs = authScope.verbRefs || []
    const authMethodRefs = authScope.methodRefs || []
    if (scope.equipmentIds?.some((id) => authEquipRefs.some((r: any) => r.id === id))) return true
    if (scope.equipmentClassIds?.some((id) => authClassRefs.some((r: any) => r.id === id))) return true
    if (scope.verbIds?.some((id) => authVerbRefs.some((r: any) => r.id === id))) return true
    if (scope.methodIds?.some((id) => authMethodRefs.some((r: any) => r.id === id))) return true
    return false
  })

  const matchingAuthorizations = matchingAuths.map((a) => ({
    id: a.id, status: a.payload?.status || 'unknown', effectiveAt: a.payload?.effectiveAt,
    expiresAt: a.payload?.expiresAt, supervisedOnly: a.payload?.supervisedOnly || false
  }))

  const hasSuspended = matchingAuths.some((a) => a.payload?.status !== 'active')
  const allExpired = matchingAuths.every((a) => {
    const exp = a.payload?.expiresAt
    return exp && new Date(exp).getTime() < now
  })

  if (matchingAuths.length === 0) return { personId, status: 'no_authorization', matchingAuthorizations, trainingGaps: [] }
  if (hasSuspended) return { personId, status: 'suspended', matchingAuthorizations, trainingGaps: [] }
  if (allExpired) return { personId, status: 'expired', matchingAuthorizations, trainingGaps: [] }

  const trainingGaps: TrainingGap[] = []
  const allRequirements = await store.list({ kind: 'equipment-training-requirement' })
  const allTrainingRecords = await store.list({ kind: 'training-record' })
  const personTraining = allTrainingRecords.filter((t) => t.payload?.personRef?.id === personId)

  // Plan 4 (M2.3): under a regulated posture, an empirical competency claim
  // (qualificationBasis method-validation / observed-execution — schema data)
  // only counts when a SIG over the record was signed by someone OTHER than
  // the person claiming competency. Lazy: signatures load only when needed.
  const EMPIRICAL_BASES = new Set(['method-validation', 'observed-execution'])
  let signatureCache: any[] | null = null
  const hasIndependentSignature = async (trainingRecord: any): Promise<boolean> => {
    if (signatureCache === null) signatureCache = await store.list({ kind: 'signature' })
    const recordId = trainingRecord.recordId ?? trainingRecord.id
    return signatureCache.some(
      (sig: any) =>
        sig.payload?.subject?.recordId === recordId &&
        sig.payload?.signedBy !== personId,
    )
  }

  const relevantRequirements = allRequirements.filter((req) => {
    const reqScope = req.payload?.scope || {}
    if (scope.equipmentIds?.includes(reqScope.equipmentRef?.id)) return true
    if (scope.equipmentClassIds?.includes(reqScope.equipmentClassRef?.id)) return true
    return false
  })

  for (const req of relevantRequirements) {
    const requiredMaterials = req.payload?.requiredTrainingMaterialRefs || []
    for (const matRef of requiredMaterials) {
      const materialId = matRef.id
      const trainingMaterialLabel = matRef.label
      const trainingRecord = personTraining.find((t) => t.payload?.trainingMaterialRef?.id === materialId)
      if (!trainingRecord) {
        trainingGaps.push({ requirementId: req.id, trainingMaterialId: materialId, trainingMaterialLabel, reason: 'missing' })
      } else {
        const status = trainingRecord.payload?.status
        const expiresAt = trainingRecord.payload?.expiresAt
        const basis = trainingRecord.payload?.qualificationBasis
        if (status === 'failed') {
          trainingGaps.push({ requirementId: req.id, trainingMaterialId: materialId, trainingMaterialLabel, reason: 'failed' })
        } else if (expiresAt && new Date(expiresAt).getTime() < now) {
          trainingGaps.push({ requirementId: req.id, trainingMaterialId: materialId, trainingMaterialLabel, reason: 'expired' })
        } else if (
          options.requireIndependentSignatures === true &&
          typeof basis === 'string' &&
          EMPIRICAL_BASES.has(basis) &&
          !(await hasIndependentSignature(trainingRecord))
        ) {
          trainingGaps.push({ requirementId: req.id, trainingMaterialId: materialId, trainingMaterialLabel, reason: 'self_signed' })
        }
      }
    }
  }

  const status: AuthorizationReadiness['status'] = trainingGaps.length > 0 ? 'training_gap' : 'authorized'
  return { personId, status, matchingAuthorizations, trainingGaps }
}
