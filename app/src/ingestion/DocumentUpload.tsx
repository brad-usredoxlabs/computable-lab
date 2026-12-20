import { useEffect, useRef, useState } from 'react'
import { apiClient } from '../shared/api/client'
import { describeApiError } from '../shared/api/errors'

type Item = { name: string; status: string; id?: string; issue?: string }

export function DocumentUpload({ accept, encode, saved, open }: {
  accept: string
  encode: (file: File) => Promise<string>
  saved: (id: string, info: { title: string; sourceUrl: string }) => void
  open: (id: string) => void
}) {
  const input = useRef<HTMLInputElement>(null)
  const active = useRef(false)
  const [busy, setBusy] = useState(false)
  const [items, setItems] = useState<Item[]>([])
  useEffect(() => () => { active.current = false }, [])

  async function upload(files: File[]) {
    if (!files.length || active.current) return
    active.current = true
    setBusy(true)
    setItems(files.map(file => ({ name: file.name, status: 'Waiting' })))
    // Keep only one encoded document in memory and stop starting requests on navigation.
    for (const [index, file] of files.entries()) {
      if (!active.current) return
      function update(status: string, id?: string, issue?: string) {
        setItems(rows => rows.map((row, i) => i === index ? { name: file.name, status, id, issue } : row))
      }
      try {
        if (!file.size) throw Error('This file is empty.')
        if (file.size > 25 * 1024 * 1024) throw Error('Choose a file up to 25 MiB.')
        update('Uploading and reading text…')
        const contentBase64 = await encode(file)
        if (!active.current) return
        const result = await apiClient.uploadGraphLemurVendorPdf({ fileName: file.name, contentBase64 })
        if (!active.current) return
        const artifact = result.recordedArtifact
        if (!artifact) throw Error(result.recordWriteError || 'No saved document was returned. Check the document list before retrying.')
        const warning = result.extraction?.diagnostics?.find(d => d.severity === 'error' || d.severity === 'warning')
        const pages = artifact.extractedTextPageCount
        update('Saved', artifact.recordId, warning?.message || (!pages ? 'No text was extracted. Check the original file.' : undefined))
        saved(artifact.recordId, { title: result.sourcePdf?.title || file.name, sourceUrl: '' })
      } catch (err) {
        update('Save unconfirmed', undefined, err instanceof Error ? err.message : describeApiError(err))
      }
    }
    active.current = false
    setBusy(false)
  }

  return <div className="document-upload">
    <div className="vendor-pdf-search__upload" data-testid="vendor-pdf-upload"
      onDragOver={event => event.preventDefault()}
      onDrop={event => { event.preventDefault(); void upload(Array.from(event.dataTransfer.files)) }}>
      <button type="button" className="vendor-pdf-search__submit" data-testid="vendor-pdf-upload-button"
        disabled={busy} onClick={() => input.current?.click()}>{busy ? 'Uploading…' : 'Choose files'}</button>
      <span>{busy ? 'Stay here until the queue finishes.' : 'or drop documents here'}</span>
      <small>PDF, Word, text, spreadsheets and images · Up to 25 MiB each</small>
      <input ref={input} type="file" multiple hidden accept={accept} data-testid="vendor-pdf-upload-input"
        disabled={busy} aria-label="Upload documents" onChange={event => {
          void upload(Array.from(event.currentTarget.files ?? []))
          event.currentTarget.value = ''
        }}/>
    </div>
    {items.length > 0 && <div className="document-queue" aria-live="polite">
      <strong>{items.filter(item => item.id).length} of {items.length} saved</strong>
      {items.map((item, index) => <div key={index}>
        <span>{item.name}</span>
        <span>{item.status}</span>
        {item.id && <button type="button" disabled={busy} onClick={() => open(item.id!)}>Review</button>}
        {item.issue && <small>{item.issue}</small>}
      </div>)}
    </div>}
  </div>
}
