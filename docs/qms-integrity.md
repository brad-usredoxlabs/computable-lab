# Controlled document integrity

## What establishes a release

A signed controlled document is usable through the initialized record store when its repository ID, path and exact YAML match the most recent committed publication in the independent journal. An effective release must also be in the effective state. A matching Git author, a valid commit or a signature on an earlier revision cannot substitute for this check. The publisher serializes human-authored content including HTML. Its attestation establishes the bytes it accepted, without establishing who typed each sentence or whether AI helped draft it.

Phases 8–10 enforce verified writes, lifecycle transitions, retention and mandatory evidence. Phases 11–12 sign the publication and record the build and serialization inputs. Phase 13 provides a publisher provisioning tool and an optional receive hook for embedded Git. Phase 14 checks live store reads, filters index rebuilds and exposes **Quality & Governance → Document integrity**.

This covers the controlled-document schema, the document-controlled-signing lifecycle, reserved DOC- IDs, and associated signature and revision records. Ordinary notebook records keep their existing workflows. Other lifecycle families, instrument exports, printed copies and cached search metadata have separate controls. Always fetch the current record through the store before use. The secondary audit-event stream remains best effort. The mandatory authority is the signed journal.

## Prepare a deployment

1. Inventory existing documents before deploying this build. Without CL_QMS_HOME the server withholds controlled documents and refuses their publication. Unsigned documents remain quarantined even after provisioning. Preserve the old repository and any historic evidence. Reconcile each legacy item under change control and reissue it as a new draft with a new ID. There is no automatic enrollment. Keep the legacy archive outside the protected branch before enabling the receive hook.
2. Use a dedicated OS account and one publisher instance per repository. Restrict the data directory, worktree, bare repository, credentials and journal to that account. Use a 0077 service umask and private directories. Keep running code, Git hook scripts and service configuration under separately reviewed deployment control. Prevent direct shell access by lab users. Separate the journal directory from the workspace and keep it out of Git.
3. Review a JSON roster of user IDs. For example, use the following structure with actual verified accounts.

```json
{
  "USR-A": ["author"],
  "USR-B": ["reviewer"],
  "USR-C": ["approver"],
  "USR-QA": ["auditor"]
}
```

4. Run the following from the application checkout as the publisher. The private directory must be new. Store an independent copy of trust.pem with QA and record its SHA-256 fingerprint. Never put publisher.pem in an evidence export.

```sh
node server/qms-init.mjs /srv/cl/publisher-main /srv/cl/reviewed-roles.json
sha256sum /srv/cl/publisher-main/trust.pem
export CL_QMS_HOME=/srv/cl/publisher-main
```

5. Set CL_QMS_HOME in the service environment before startup. Review roster changes and restart the service. Grant matching active lifecycle roles and explicit document write access to the author, reviewer and approver. The creator receives the normal owner policy. A missing ACL blocks subsequent use through document handlers. Audit export requires a verified session, unscoped lab admin and independent auditor authorization. The packet contains the whole repository's controlled history including confidential drafts.
6. On a previously initialized embedded bare repository with branch main and standard hooks, install the optional receive control. The last argument is the configured repository ID. The installer refuses to replace an existing hook. Check that the service account can execute the installed Node binary and scripts.

```sh
node server/qms-install-hook.mjs /srv/cl/data/repos/main.git /srv/cl/publisher-main main
```

The hook accepts one direct child commit on main at a time. It checks registered paths against signed preparations or completed writes, blocks removal and rejects unregistered document paths. For transactional Git stores the application signs a preparation for the final staged bytes, publishes the transaction, then checks those bytes at the returned commit before signing the completed publication. The embedded store reads the bare repository. Its compatibility worktree may lag behind. The receive hook applies to pushes, while the application checks also cover direct transaction publication. A successful Git write alone cannot activate a publication. Serialize publication jobs. A pending preparation can block further pushes until the incident is resolved. The hook does not control GitHub, local filesystem writes, alternate repositories or someone with admin access to the host. Protect hosted branches and deployment credentials separately. A process with access to publisher.pem can issue attestations. This implementation uses a local application signing key and password reauthentication for people.

## Verify and respond

Submit a saved draft. Have a distinct reviewer sign for approved and a third user sign for effective. The lifecycle retains the action code approved for both stages. Required target state and signed journal actions distinguish their meanings. Use draft copy to retain family lineage. Retire the earlier effective version before activating a replacement. Archive retains evidence indefinitely. No automated purge is provided.

Download the journal in Document integrity. Verify it with the independently retained key on a trusted machine using the recorded YAML dependency. Use the actual repository ID.

```sh
node server/qms-verify.mjs export controlled-documents.json /qa/trust.pem main
```

The verifier checks Ed25519 signatures, sequence, predecessor hashes, preparation pairs and serialized outputs. Version 2 reproduces YAML from the signed JSON input. Version 1 demo entries support YAML round-trip verification only. Review pending IDs and compare the final head against an independently retained checkpoint for the same export. An optional final argument enforces that exact head. Retain successive exports and heads off-host. A complete rollback of both the repository and local journal can otherwise evade detection after restart.

For a mismatch, stop distribution, preserve the worktree, repository and consistent SQLite backup, and investigate the actor, release, dependency and key history. Restore only from independently verified evidence. Recheck the current file and journal before returning it to use. For a pending write, freeze publication and reconcile the last consistent backup under QA review. Preserve the failed attempt separately. No automatic retry, signature regeneration or promotion of an incomplete write is performed. Test recovery and key replacement before rollout. Rotation and host compromise recovery require a separately approved migration.

## Regression checks

Run from server with a disposable HOME. The integrity suite creates isolated embedded Git repositories, installs the receive hook, exercises a publication, attempts a manual change and merge, and tests audit failures.

```sh
HOME="$(mktemp -d)" node_modules/.bin/vitest run src/integrity src/governance src/revisions src/store --minWorkers=1 --maxWorkers=2
```
