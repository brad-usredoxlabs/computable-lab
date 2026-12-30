import { useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { analysisApi } from './analysisApi'

const methods = {
  lab_qpcr: {
    label: 'qPCR',
    help: 'Well and Ct or Cq. Optional target and sample columns.',
    x: '',
    y: 'Ct or Cq column',
  },
  lab_mass_spec: {
    label: 'Mass spectrometry',
    help: 'm/z or time and intensity. Group separate scans explicitly.',
    x: 'm/z or time column',
    y: 'Intensity column',
  },
  lab_flow: {
    label: 'Flow cytometry',
    help: 'One row per event for paired channels, or long rows for distributions only.',
    x: 'First channel',
    y: 'Second channel',
  },
}
type Method = keyof typeof methods

export function AssayTools({
  analysisId,
  recordIds,
  busy,
  setBusy,
  onError,
}: {
  analysisId?: string
  recordIds: string[]
  busy: boolean
  setBusy: (value: boolean) => void
  onError: (value: string) => void
}) {
  const file = useRef<HTMLInputElement>(null)
  const navigate = useNavigate()
  const [method, setMethod] = useState<Method>('lab_qpcr')
  const spec = methods[method]
  async function submit(operation: () => Promise<{ id: string }>) {
    setBusy(true)
    onError('')
    try {
      const result = await operation()
      navigate('/pi-analysis/' + result.id)
    } catch (error) {
      onError((error as Error).message)
    } finally {
      setBusy(false)
    }
  }
  function importTable(input: File) {
    void submit(async () => {
      if (!/\.(csv|tsv)$/i.test(input.name) || input.size > 2097152)
        throw Error('Choose a CSV or TSV up to 2 MiB.')
      const text = new TextDecoder('utf-8', { fatal: true }).decode(await input.arrayBuffer())
      return analysisApi('import', {
        text,
        format: input.name.toLowerCase().endsWith('.tsv') ? 'tsv' : 'csv',
      })
    })
  }
  return (
    <details className="pa-assays" open={!analysisId}>
      <summary>qPCR, mass spectrometry and flow cytometry</summary>
      <div className="pa-row">
        <input
          hidden
          ref={file}
          type="file"
          accept=".csv,.tsv"
          aria-label="Upload table"
          onChange={(event) => {
            const input = event.currentTarget.files?.[0]
            event.currentTarget.value = ''
            if (input) importTable(input)
          }}
        />
        <button type="button" disabled={busy} onClick={() => file.current?.click()}>
          Import CSV or TSV
        </button>
        <small>UTF-8 · 2 MiB maximum · uploads a private draft to this server</small>
      </div>
      <form
        key={method}
        onSubmit={(event) => {
          event.preventDefault()
          const fields = Object.fromEntries(
            Array.from(new FormData(event.currentTarget)).filter(([, v]) => String(v).trim()),
          )
          void submit(() =>
            analysisApi('assay', { name: method, selected: analysisId, options: { recordIds, ...fields } }),
          )
        }}
      >
        <div className="pa-row">
          <select
            aria-label="Analysis tool"
            value={method}
            onChange={(e) => setMethod(e.target.value as Method)}
          >
            {Object.entries(methods).map(([key, s]) => (
              <option key={key} value={key}>
                {s.label}
              </option>
            ))}
          </select>
          <button disabled={busy || !recordIds.length}>Analyze {spec.label}</button>
          <button
            disabled={busy}
            type="button"
            onClick={() => submit(() => analysisApi('assay', { name: method, options: { example: true } }))}
          >
            Synthetic demo
          </button>
        </div>
        <small>
          {spec.help}{' '}
          {recordIds.length
            ? 'Using ' + recordIds.join(', ') + '.'
            : 'Import a table or enter measurement IDs in Code.'}
        </small>
        <div className="pa-row">
          {Object.entries({ x: spec.x, y: spec.y, group: 'Group column' }).map(
            ([key, label]) =>
              label && (
                <input
                  key={key}
                  name={key}
                  aria-label={label}
                  placeholder={label + ' (optional)'}
                  maxLength={100}
                />
              ),
          )}
        </div>
      </form>
    </details>
  )
}
