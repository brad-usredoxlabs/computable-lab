import {Link} from 'react-router-dom'
/**
 * L2-RUN-ACQUISITION-SECTION-1 (unit u1acqdoor) — the RUN-OWNED acquisition
 * section. The run is the provenance record: an acquisition attaches to the
 * RUN, not to an instrument-sequence accident (RUN-IS-THE-PROVENANCE-RECORD,
 * 2026-11-14; restated by Brad 2026-11-16).
 *
 * Always-present data door (the defect this unit ends):
 *   - mounts on EVERY kind-'run' page, even when nothing links an
 *     instrument-sequence (GcRunSheetSection returns null in that case — the
 *     gating defect; THIS section does NOT share that gate). It is the ONE
 *     data surface the run owns, the precondition for retiring the legacy
 *     /runs/<id>/editor/results page and for L2-RUN-ACQUISITION-FILE-UPLOAD-1.
 *   - lists the acquisition-package records whose `sourceRunRef` names THIS
 *     run (the existing records API — no second store, no new read method: a
 *     package links to the run via sourceRunRef, the same ref the register
 *     door writes).
 *   - empty state names the absence ("No instrument data attached to this
 *     run yet") and offers the attach affordance.
 *
 * The attach affordance reuses the ONE acquisition write
 * (`apiClient.registerAcquisitionPackage` — the existing acquisition-package
 * register door, /acquisition-packages/register). It does NOT reimplement a
 * second store or a second attach path. For a run with NO instrument-sequence
 * the door's entry-scoped binding (an instrument-sequence-entry) is absent, so
 * the form uses the door's RUN-scoped binding (u1acqgraph): `sourceRunRef`
 * (the run) + `eventGraphRef` (the run's method graph) + `assayType`. A
 * `sourceRunRef`-only body does NOT pass the door's MATERIAL_OR_ENTRY_REQUIRED
 * guard — the run-scoped path names the run's method graph, which is exactly
 * why a run with no sequence can still attach (the acceptance run
 * RUN-2026-11-14-run-571a carries a methodEventGraphId).
 *
 * Presentation only: no server change, no new read method. The device dropdown
 * is CONFIG DATA (getConfig().storageDevices — the config device id, never a
 * mount path); the directoryKey is a plain text input; the assayType is the
 * measurement schema's enum (the door requires it for an event-graph-scoped
 * call). Failure surfaces render the NAMED token (never a silent disable).
 */
import { useCallback, useEffect, useState } from 'react'
import { apiClient, AcquisitionPackageClientError, ACQUISITION_PACKAGE_CLIENT_ERROR_MESSAGES } from '../../shared/api/client'
import type { RecordEnvelope } from '../../types/kernel'
import './RunAcquisitionSection.css'

// The measurement schema's assayType enum (the run-scoped register door
// requires it when eventGraphRef is present + entryRef absent — it is never
// defaulted by the handler; the caller declares the assay).
const ASSAY_TYPES = ['qpcr', 'plate_reader', 'microscopy', 'gc_fid', 'gc_ms', 'flow', 'other'] as const
type AssayType = (typeof ASSAY_TYPES)[number]

interface StorageDevice {
  id: string
  label?: string
  kind?: string
  mountPath?: string
}

/** One attached acquisition package (the ACQP record, run-scoped). */
interface AttachedPackage {
  recordId: string
  title?: string
  storageDeviceId?: string
  directoryKey?: string
  registeredAt?: string
}

export function RunAcquisitionSection({
  runId,
  eventGraphId,
  onClose,
}: {
  runId: string
  /** The run's method event-graph id (the door's run-scoped binding). Absent
   *  for a run with no method graph — the attach form then names that, it does
   *  not conjure a graph (a missing identity is never conjured). */
  eventGraphId?: string
  /** Collapse the door (the page mounts it only while the scientist has it
   *  open). Absent = the door is not collapsible on this surface. */
  onClose?: () => void
}) {
  const [packages, setPackages] = useState<AttachedPackage[] | null>(null)
  const [listError, setListError] = useState<string | null>(null)
  const [attachOpen, setAttachOpen] = useState(false)

  // The ONE acquisition read: the existing records API, filtered to the
  // packages whose sourceRunRef names THIS run. The section owns its own
  // single probe (it is NOT gated on a sequence probe).
  const load = useCallback(async () => {
    setListError(null)
    try {
      const { records } = await apiClient.listRecordsByKind('acquisition-package', 1000)
      const attached = records
        .filter((r) => (r.payload?.sourceRunRef as { id?: string } | undefined)?.id === runId)
        .map((r: RecordEnvelope) => {
          const p = r.payload as Record<string, unknown>
          return {
            recordId: r.recordId,
            ...(typeof p.title === 'string' ? { title: p.title } : {}),
            ...(typeof p.storageDeviceId === 'string' ? { storageDeviceId: p.storageDeviceId } : {}),
            ...(typeof p.directoryKey === 'string' ? { directoryKey: p.directoryKey } : {}),
            ...(typeof p.registeredAt === 'string' ? { registeredAt: p.registeredAt } : {}),
          }
        })
      setPackages(attached)
    } catch (err) {
      setListError(err instanceof Error ? err.message : String(err))
    }
  }, [runId])

  useEffect(() => {
    void load()
  }, [load])

  const empty = packages !== null && packages.length === 0

  return (
    <section
      id="run-acquisition"
      data-testid="run-acquisition-section"
      className="run-acquisition"
      tabIndex={-1}
    >
      <header className="run-acquisition__head">
        <h2 className="run-acquisition__title">Instrument data</h2>
        <Link to={'/runs/'+encodeURIComponent(runId)+'/gc'}>GC Review</Link>
        <Link to={'/runs/'+encodeURIComponent(runId)+'/analysis'}>Analysis</Link>
        <span className="run-acquisition__subtitle">acquisition packages attached to this run</span>
        {onClose ? (
          <button
            type="button"
            className="run-acquisition__close"
            data-testid="run-acquisition-close"
            title="Hide instrument data"
            onClick={onClose}
          >
            Hide
          </button>
        ) : null}
      </header>

      {listError && (
        <p className="run-acquisition__list-error" role="alert">
          Could not load the attached packages: {listError}
        </p>
      )}

      {packages === null && !listError && <p className="run-acquisition__loading">Loading attached packages…</p>}

      {empty && (
        <div className="run-acquisition__empty" data-testid="run-acquisition-empty">
          <p className="run-acquisition__empty-text">No instrument data attached to this run yet</p>
        </div>
      )}

      {packages !== null && !empty && (
        <ul className="run-acquisition__list" data-testid="run-acquisition-list">
          {packages.map((p) => (
            <li key={p.recordId} className="run-acquisition__item" data-testid="run-acquisition-item">
              <span className="run-acquisition__id">{p.recordId}</span>
              <span className="run-acquisition__loc">
                {p.storageDeviceId ?? '—'} · {p.directoryKey ?? '—'}
              </span>
              {p.registeredAt ? <time className="run-acquisition__created" dateTime={p.registeredAt}>{p.registeredAt}</time> : null}
              <span style={{ display: 'inline-flex', gap: '0.5rem', marginLeft: 'auto' }}>
                <Link to={'/runs/' + encodeURIComponent(runId) + '/gc'}>GC Review</Link>
                <Link to={'/runs/' + encodeURIComponent(runId) + '/analysis'}>Analyze</Link>
              </span>
            </li>
          ))}
        </ul>
      )}

      {/* u2fix (defect 1): the attach control lives OUTSIDE the empty branch —
          a run that ALREADY has attached packages still offers the affordance
          (decision rule 4, "one run, many instruments": a second readout is
          attached through the SAME run-scoped register write). Visible below
          the list when non-empty, in the door when empty. */}
      {packages !== null && (
        <div className="run-acquisition__attach">
          {!attachOpen ? (
            <button
              type="button"
              className="run-acquisition__attach-btn"
              data-testid="run-acquisition-attach"
              onClick={() => setAttachOpen(true)}
            >
              Attach instrument data
            </button>
          ) : (
            <RunScopedAttachForm
              runId={runId}
              eventGraphId={eventGraphId}
              onAttached={() => {
                setAttachOpen(false)
                void load()
              }}
              onCancel={() => setAttachOpen(false)}
            />
          )}
        </div>
      )}
    </section>
  )
}

/**
 * The run-scoped attach form: the ONE register write, invoked with the door's
 * run-scoped binding (sourceRunRef + eventGraphRef + assayType) so a run with
 * NO instrument-sequence can still attach its .D directory to the run.
 *
 * Reuses the same failure-surface posture as GcAttachPanel (the GC attach
 * panel's register flow): the device dropdown is CONFIG data (the config
 * device id, never a mount path); the directoryKey is a plain input; a
 * `not-configured` state (no devices) renders a stated reason (never a
 * disabled Register pretending); a register failure renders the NAMED token
 * from AcquisitionPackageClientError (no conflation, no silent disable).
 * Mounting the form NEVER registers — the Register button is the only writer.
 */
function RunScopedAttachForm({
  runId,
  eventGraphId,
  onAttached,
  onCancel,
}: {
  runId: string
  eventGraphId?: string
  onAttached: () => void
  onCancel: () => void
}) {
  const [devices, setDevices] = useState<StorageDevice[]>([])
  const [deviceId, setDeviceId] = useState('')
  const [directoryKey, setDirectoryKey] = useState('')
  // u2fix (defect 4): the assay starts UNSELECTED. The measurement schema's
  // enum is declared by the caller (the door never defaults it) — silently
  // minting a measurement labelled 'other' when the user never touches the
  // dropdown is a mislabelled record. Empty string = no choice yet.
  const [assayType, setAssayType] = useState<AssayType | ''>('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<{ token: string; message: string } | null>(null)
  const [configError, setConfigError] = useState<string | null>(null)
  const [browseOpen, setBrowseOpen] = useState(false)
  const [browsePath, setBrowsePath] = useState('')
  const [browseEntries, setBrowseEntries] = useState<Array<{ name: string; path: string; isDirectory: boolean }>>([])
  const [browseBusy, setBrowseBusy] = useState(false)
  const [browseError, setBrowseError] = useState<string | null>(null)

  const loadDirectory = async (targetPath: string) => {
    if (!deviceId) return
    setBrowseBusy(true)
    setBrowseError(null)
    try {
      const res = await apiClient.browseStorage(deviceId, targetPath)
      const dirs = (res.entries ?? [])
        .filter((e) => e.isDirectory)
        .sort((a, b) => a.name.localeCompare(b.name))
      setBrowsePath(res.path ?? targetPath)
      setBrowseEntries(dirs)
    } catch (err) {
      setBrowseError(err instanceof Error ? err.message : String(err))
    } finally {
      setBrowseBusy(false)
    }
  }

  const toggleBrowse = () => {
    if (browseOpen) {
      setBrowseOpen(false)
      return
    }
    setBrowseOpen(true)
    void loadDirectory(browsePath)
  }

  // The device dropdown is CONFIG DATA (GET /config) — the config device id,
  // never a mount path. Default to the default device (config `default: true`).
  useEffect(() => {
    let cancelled = false
    apiClient
      .getConfig()
      .then((cfg) => {
        if (cancelled) return
        const list = (cfg.storageDevices ?? []) as StorageDevice[]
        setDevices(list)
        setConfigError(null)
        const def = list.find((d) => (d as { default?: boolean }).default) ?? list[0]
        if (def) setDeviceId(def.id)
      })
      .catch((err) => {
        if (!cancelled) setConfigError(err instanceof Error ? err.message : String(err))
      })
    return () => {
      cancelled = true
    }
  }, [])

  const register = async () => {
    if (busy) return
    if (!deviceId || !directoryKey.trim() || assayType === '') {
      setError({ token: 'MISSING_INPUT', message: 'Choose a storage device, the .D directory, and the assay.' })
      return
    }
    setError(null)
    setBusy(true)
    try {
      await apiClient.registerAcquisitionPackage({
        deviceId,
        directoryKey,
        sourceRunRef: { kind: 'record', id: runId, type: 'run' },
        ...(eventGraphId ? { eventGraphRef: { kind: 'record', id: eventGraphId, type: 'event-graph' } } : {}),
        assayType,
      })
      onAttached()
    } catch (err) {
      if (AcquisitionPackageClientError.isAcquisitionPackageError(err)) {
        setError({
          token: err.code,
          message: ACQUISITION_PACKAGE_CLIENT_ERROR_MESSAGES[err.code] ?? err.message,
        })
      } else {
        setError({
          token: 'ACQUISITION_PACKAGE_UNKNOWN',
          message: err instanceof Error ? err.message : String(err),
        })
      }
    } finally {
      setBusy(false)
    }
  }

  // A config FETCH failure is a NAMED error — never the "no devices" lie.
  if (configError) {
    return (
      <div className="run-acquisition__form" data-testid="run-acquisition-attach-form">
        <span className="run-acquisition__form-error" role="alert" data-testid="run-acquisition-configerror">
          Could not load the storage device config: {configError}
        </span>
      </div>
    )
  }

  // The not-configured arm (dead-chrome clause): no devices = a stated reason,
  // never a disabled Register pretending.
  if (devices.length === 0) {
    return (
      <div className="run-acquisition__form" data-testid="run-acquisition-attach-form">
        <span className="run-acquisition__form-reason" data-testid="run-acquisition-notconfigured">
          No storage devices are configured — a storage device must be added to the lab config before a .D directory can be attached.
        </span>
      </div>
    )
  }

  // No method graph on this run: the door's run-scoped binding names the run's
  // method graph (eventGraphRef), so without one the .D can't be attached to
  // the run's method. State it (never conjure a graph, never a silent disable).
  if (!eventGraphId) {
    return (
      <div className="run-acquisition__form" data-testid="run-acquisition-attach-form">
        <span className="run-acquisition__form-reason" data-testid="run-acquisition-nomethod">
          This run has no method graph yet — attach a method so a .D directory can be registered to the run.
        </span>
      </div>
    )
  }

  return (
    <div className="run-acquisition__form" data-testid="run-acquisition-attach-form">
      <label className="run-acquisition__label" htmlFor="run-acquisition-device">
        Device
      </label>
      <select
        id="run-acquisition-device"
        data-testid="run-acquisition-attach-device"
        value={deviceId}
        onChange={(e) => {
          setDeviceId(e.target.value)
          setBrowseOpen(false)
          setBrowsePath('')
          setBrowseEntries([])
          setBrowseError(null)
        }}
      >
        {devices.map((d) => (
          <option key={d.id} value={d.id}>
            {d.label ?? d.id}
          </option>
        ))}
      </select>
      <label className="run-acquisition__label" htmlFor="run-acquisition-directory">
        .D directory
      </label>
      <div style={{ display: 'flex', gap: '0.5rem', alignItems: 'center' }}>
        <input
          id="run-acquisition-directory"
          data-testid="run-acquisition-attach-directory"
          value={directoryKey}
          placeholder="path/relative/to/device/root.D"
          onChange={(e) => setDirectoryKey(e.target.value)}
          style={{ flex: 1 }}
        />
        <button
          type="button"
          data-testid="run-acquisition-attach-browse"
          onClick={toggleBrowse}
        >
          {browseOpen ? 'Hide folders' : 'Browse…'}
        </button>
      </div>
      {browseOpen && (
        <div
          className="run-acquisition__browser"
          data-testid="run-acquisition-attach-browser"
          style={{
            marginTop: '0.375rem',
            marginBottom: '0.5rem',
            padding: '0.5rem',
            border: '1px solid var(--cl-border, #3a4150)',
            borderRadius: '0.375rem',
            background: 'var(--cl-bg-elev, #161b22)',
            color: 'var(--cl-text, #e6edf3)',
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', marginBottom: '0.375rem', fontSize: '0.85em' }}>
            <span style={{ fontFamily: 'monospace', flex: 1, overflow: 'hidden', textOverflow: 'ellipsis' }}>
              /{browsePath}
            </span>
            {browsePath && (
              <button
                type="button"
                data-testid="run-acquisition-attach-browse-up"
                onClick={() => {
                  const parent = browsePath.split('/').slice(0, -1).join('/')
                  void loadDirectory(parent)
                }}
              >
                Up
              </button>
            )}
            <button
              type="button"
              onClick={() => void loadDirectory(browsePath)}
              disabled={browseBusy}
            >
              {browseBusy ? 'Loading…' : 'Refresh'}
            </button>
          </div>
          {browseError && (
            <div className="run-acquisition__form-error" role="alert" data-testid="run-acquisition-attach-browse-error">
              {browseError}
            </div>
          )}
          {!browseBusy && !browseError && browseEntries.length === 0 && (
            <div style={{ fontSize: '0.85em', color: '#6b7280' }}>No subdirectories in this folder.</div>
          )}
          {browseEntries.length > 0 && (
            <ul style={{ listStyle: 'none', margin: 0, padding: 0, maxHeight: '12rem', overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: '0.25rem' }}>
              {browseEntries.map((entry) => {
                const isDotD = entry.name.toLowerCase().endsWith('.d')
                return (
                  <li key={entry.path} style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', fontSize: '0.85em' }}>
                    <button
                      type="button"
                      style={{ flex: 1, textAlign: 'left', fontFamily: 'monospace' }}
                      onClick={() => {
                        if (isDotD) {
                          setDirectoryKey(entry.path)
                          setBrowseOpen(false)
                        } else {
                          void loadDirectory(entry.path)
                        }
                      }}
                    >
                      {isDotD ? '📦 ' : '📁 '}
                      {entry.name}
                    </button>
                    {!isDotD && (
                      <button
                        type="button"
                        onClick={() => {
                          setDirectoryKey(entry.path)
                          setBrowseOpen(false)
                        }}
                      >
                        Select
                      </button>
                    )}
                  </li>
                )
              })}
            </ul>
          )}
        </div>
      )}
      <label className="run-acquisition__label" htmlFor="run-acquisition-assay">
        Assay
      </label>
      <select
        id="run-acquisition-assay"
        data-testid="run-acquisition-attach-assay"
        value={assayType}
        onChange={(e) => setAssayType(e.target.value as AssayType | '')}
      >
        <option value="" disabled>
          Select the assay…
        </option>
        {ASSAY_TYPES.map((t) => (
          <option key={t} value={t}>
            {t}
          </option>
        ))}
      </select>
      <div className="run-acquisition__form-actions">
        <button type="button" className="run-acquisition__register-btn" data-testid="run-acquisition-attach-register" onClick={() => void register()}>
          {busy ? 'Registering…' : 'Attach .D'}
        </button>
        <button type="button" className="run-acquisition__cancel-btn" data-testid="run-acquisition-attach-cancel" onClick={onCancel}>
          Cancel
        </button>
      </div>
      {(!deviceId || !directoryKey.trim() || assayType === '') && !error && !busy && (
        <span className="run-acquisition__hint" data-testid="run-acquisition-attach-hint">
          Pick a device, the .D directory, and the assay to attach.
        </span>
      )}
      {error && (
        <div className="run-acquisition__form-error" data-testid="run-acquisition-attach-error">
          <span className="run-acquisition__form-error-token" data-testid="run-acquisition-attach-error-token">
            {error.token}
          </span>
          <span>{error.message}</span>
        </div>
      )}
    </div>
  )
}
