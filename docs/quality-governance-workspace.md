# Quality & Governance

Open the brand menu or Settings and choose **Quality & Governance**. The account menu also opens **My access**.

## For investigators

- Use **My access** to search the supported record kinds, select a creator or visibility filter, and inspect the effective read and write decisions. The detail pane distinguishes lifecycle locks from record permissions. Open a record to use the existing sharing dialog. Required readers are listed separately from editable grants.
- A record marked **Open** lacks an effective access policy. The existing local ACL evaluator permits access to these records. Missing policy does not mean private.
- **Training & calibration** shows recorded outcomes and dates. Check the source before acting on an expiry. A newer record may supersede an older one. Personal training requires a linked personnel profile.
- The protocol panel accepts an intended use at run start. Where an applicable policy distinguishes uses, declare one before starting. A saved use on the run takes precedence. The server applies the lab baseline and all matching additional checks. A matched control rule requires a linked plan. If acknowledgement is requested, review the findings, check the acknowledgement box and start again. Selecting a purpose does not qualify a result for release.

## For QA

The studio requires an authenticated session and an unscoped admin role grant. A project lead, local identity selection or record ownership alone does not qualify. Two different authorized accounts are required for publication. This is the initial deployment choice for the new studio.

1. Use **Policy studio** to select the laboratory or a readable project. A project rule uses explicit studyId, links.studyId or projectIds membership, plus the study itself. It does not grant access through a citation, a parent experiment alone, a file path or scientific similarity.
2. Choose a record kind and user or group for sharing. Required read is checked dynamically through AuthorizationService. Default read is stamped when an owner ACL is created. Removing a default does not retract existing individual grants. Removing a project rule leaves the lab rule in force. The studio cannot grant editing or signing authority.
3. Alternatively choose a run control, intended use and bundle. This adds readiness checks for that use. The most restrictive decision among matching bundles wins. Use the inherited setting to remove the extra rule.
4. Preview before submission. A sharing preview counts changes to current user-record read decisions. For an individual test choose a reader and a record you can read. A run preview compares plan readiness under the existing and proposed rules. It does not start a run or certify that an operator may execute it.
5. Give a reason and submit. A different administrator opens **Review & history**, enters a review rationale and reauthenticates to reject or publish. If the effective version or evaluated impact changed, reject the outdated proposal and prepare a fresh one. To reverse an effective rule, select it and submit its replacement or removal through review.

The original lab bundle selector and advanced ownership settings retain their existing direct administration paths. The new review workflow applies to studio rules. It does not retroactively govern legacy configuration changes.

## For project leads

**Project oversight** shows visible project-linked work by recorded creator. It uses the existing permission-filtered inquiry reader for project evidence. The mixed-evidence marker requires explicit opposing relationship verbs. It does not infer a scientific consensus or count independent replications. Creator filtering applies to work counts, while evidence remains project-wide.

## Operations and limits

The server reads a local proposal and decision journal under the configured data directory in `governance/<encoded repository id>.policies/`. Back up the directory together with records. The journal uses exclusive file links to serialize publication and must be on a filesystem supporting them. It is outside ordinary record CRUD and Git synchronization. A multi-server deployment needs a common authoritative policy store. The journal is not independently signed or protected against host administrators. The existing audit event service also receives a best-effort event.

The catalog covers the kinds in server/src/governance/WorkspaceTypes.ts. Access checks rely on existing application authorization, including its local identity fallback. Studio publication adds verified session and reviewer password checks. Raw storage access, independent MCP tools, AI retrieval paths, policy-file integrity, electronic-signature validation and physical document distribution need separate deployment controls. This workspace does not establish regulated compliance.

## Regression checks

Run from server/

```bash
node_modules/.bin/vitest run src/governance/Workspace.test.ts src/api/routes/RunStart src/security/AccessControlService.test.ts src/security/AclRequestSnapshot.test.ts src/security/OwnershipPolicyService.test.ts src/api/handlers/IdentityHandlers.test.ts src/api/handlers/PermissionsHandlers.test.ts src/security/LocalAuthorization.test.ts --minWorkers=1 --maxWorkers=2
```

Run from app/

```bash
node_modules/.bin/vitest run src/shell/SettingsPage.bundleError.test.tsx src/shared/shell/RecordHostPage src/event-editor/execution/ExecutionContext.test.tsx src/shared/sharing/ShareRecordDialog src/governance/ --minWorkers=1 --maxWorkers=2
```

See [Library governance pilot](library-governance.md) for setup, use decisions and verification.
