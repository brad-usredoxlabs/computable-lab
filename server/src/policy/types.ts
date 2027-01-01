/**
 * Shared compiler policy types.
 *
 * Profiles are resolved from broadest scope to narrowest scope:
 * organization -> lab -> project -> run.
 * Later profiles override earlier settings deterministically.
 */

export const POLICY_SCOPE_ORDER = ['organization', 'lab', 'project', 'run'] as const;

export type PolicyScope = typeof POLICY_SCOPE_ORDER[number];

export type PolicyDisposition = 'allow' | 'confirm' | 'deny';

export type ApprovalAuthority =
  | 'none'
  | 'run-operator'
  | 'supervisor'
  | 'project-owner'
  | 'lab-manager'
  | 'qa-reviewer'
  | 'organization-admin';

export interface AnalyticalPreRunRule {
  id: string;
  component: string;
  operation: string;
  disposition: 'confirm' | 'deny';
  reason: string;
}
export interface ScientificCommitmentRule {
  id:string;component:string;operation:string;reason:string;
  partialResults?:PolicyDisposition;
  signature?:{action:string;statement:string};
}
export interface OperationConsentSettings {
  scientificCommitments?:ScientificCommitmentRule[];
  scientificCommitment: PolicyDisposition;
  regulatedRelease: PolicyDisposition;
  physicalCommand: PolicyDisposition;
  destructiveEvidence: PolicyDisposition;
  externalDisclosure: PolicyDisposition;
  systemDeployment: PolicyDisposition;
  analyticalPreRun: AnalyticalPreRunRule[];
}

export interface CompilerPolicySettings {
  /** Scoped consequence policy. Absence uses the declared consent defaults. */
  operationConsent?: Partial<OperationConsentSettings>;
  allowAutoCreate: PolicyDisposition;
  allowSubstitutions: PolicyDisposition;
  allowPlaceholders: PolicyDisposition;
  allowRemediation: PolicyDisposition;
  allowSupervisedUse: PolicyDisposition;
  allowExpiredTraining: PolicyDisposition;
  allowExpiredAuthorization: PolicyDisposition;
  allowOutOfCalibrationEquipment: PolicyDisposition;
  allowUnqualifiedEquipment: PolicyDisposition;
  /**
   * 'deny' = lifecycle transition roles are enforced for this bundle.
   * 'allow' = transition role checks are skipped (research mode).
   * 'confirm' is valid data, but current consumers only distinguish deny vs not-deny.
   */
  enforceTransitionRoles: PolicyDisposition;
  /**
   * 'deny' = lint-declared authoring gates that opt in via
   * `authoring.gateOnPolicySetting: authoringGate` enforce their role
   * requirement for this bundle. 'allow' = those gates stand down (research
   * mode). Authoring blocks that declare NO gateOnPolicySetting ignore this
   * setting entirely — the privilege-escalation guard never sleeps.
   */
  authoringGate?: PolicyDisposition;
  /**
   * 'deny' = governed writes and lifecycle transitions require a verified
   * x-cl-session token (no header-spoofing via x-user-id). 'allow' = x-user-id
   * header is accepted (local development / sandbox mode).
   */
  requireVerifiedSessionIdentity?: PolicyDisposition;
  /**
   * Controls & QMS Plan 5: 'deny' = the AI drafter proposes NO deviation from
   * failed controls under this bundle (POL-SANDBOX zero-friction posture);
   * 'allow' = DeviationDrafter may compile evidence-pinned DEV-* drafts for
   * human review. A bundle-data gate read via resolved settings — never a
   * bundle-id branch in TS. Absent => treat as 'allow' (drafting offered) so
   * an undeclared bundle keeps the feature; the sandbox bundle declares 'deny'
   * explicitly.
   */
  deviationDrafting?: PolicyDisposition;
  approvalAuthority: ApprovalAuthority;
}

export type CompilerPolicySettingKey = keyof CompilerPolicySettings;
export type CompilerPolicyActionSettingKey =
  | 'allowAutoCreate'
  | 'allowSubstitutions'
  | 'allowPlaceholders'
  | 'allowRemediation';

export interface PolicyProfile {
  id: string;
  scope: PolicyScope;
  scopeId: string;
  priority?: number;
  description?: string;
  settings: Partial<CompilerPolicySettings>;
}

export interface ActivePolicyScope {
  organizationId: string;
  labId?: string;
  projectId?: string;
  runId?: string;
}

export interface PolicySettingOrigin {
  profileId: string;
  scope: PolicyScope;
  scopeId: string;
  priority: number;
}

export interface PolicyResolutionTraceEntry {
  profileId: string;
  scope: PolicyScope;
  scopeId: string;
  priority: number;
  overrides: CompilerPolicySettingKey[];
}

export interface ResolvedPolicyProfile {
  scope: ActivePolicyScope;
  profiles: PolicyProfile[];
  settings: CompilerPolicySettings;
  origins: Record<CompilerPolicySettingKey, PolicySettingOrigin>;
  trace: PolicyResolutionTraceEntry[];
}

export type PolicyAction =
  | 'auto-create'
  | 'substitute'
  | 'use-placeholder'
  | 'apply-remediation';

export interface PolicyActionRequest {
  action: PolicyAction;
  target: string;
  detail?: string;
}

export type PolicyDecisionDisposition = 'allowed' | 'needs-confirmation' | 'blocked';

export interface PolicyActionDecision {
  action: PolicyAction;
  target: string;
  detail?: string;
  disposition: PolicyDecisionDisposition;
  authority: ApprovalAuthority;
  settingKey: CompilerPolicyActionSettingKey;
  origin: PolicySettingOrigin;
  rationale: string;
}

export interface PolicyEvaluation {
  activeProfile: ResolvedPolicyProfile;
  decisions: PolicyActionDecision[];
}

export const DEFAULT_COMPILER_POLICY_SETTINGS: CompilerPolicySettings = {
  allowAutoCreate: 'deny',
  allowSubstitutions: 'confirm',
  allowPlaceholders: 'confirm',
  allowRemediation: 'confirm',
  allowSupervisedUse: 'confirm',
  allowExpiredTraining: 'deny',
  allowExpiredAuthorization: 'deny',
  allowOutOfCalibrationEquipment: 'deny',
  allowUnqualifiedEquipment: 'deny',
  enforceTransitionRoles: 'allow',
  authoringGate: 'allow',
  requireVerifiedSessionIdentity: 'allow',
  approvalAuthority: 'project-owner',
};
