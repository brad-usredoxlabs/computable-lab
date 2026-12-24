import { useRef, useState } from 'react'
import { enqueue, useTransfers, retry, dismiss } from './documentTransfers'
export function DocumentUpload({ accept }: { accept: string }) {
  const [policy, setPolicy] = useState('automatic')
  const input = useRef<HTMLInputElement>(null)
  const items = useTransfers()
  return (
    <div className="document-upload">
      <div
        className="vendor-pdf-search__upload"
        data-testid="vendor-pdf-upload"
        onDragOver={(event) => event.preventDefault()}
        onDrop={(event) => {
          event.preventDefault()
          enqueue(Array.from(event.dataTransfer.files), policy)
        }}
      >
        <button
          type="button"
          className="vendor-pdf-search__submit"
          data-testid="vendor-pdf-upload-button"
          onClick={() => input.current?.click()}
        >
          Choose files
        </button>
        <span>or drop documents here</span>
        <small>PDF, Word, text, spreadsheets and images · Up to 128 MiB each</small>
        <input
          ref={input}
          type="file"
          multiple
          hidden
          accept={accept}
          data-testid="vendor-pdf-upload-input"
          aria-label="Upload documents"
          onChange={(event) => {
            enqueue(Array.from(event.currentTarget.files ?? []), policy)
            event.currentTarget.value = ''
          }}
        />
      </div>
      <label>
        After upload{' '}
        <select value={policy} onChange={(e) => setPolicy(e.target.value)}>
          <option value="automatic">Discover scientific content when idle</option>
          <option value="reference">Reference only · search without mining</option>
        </select>
      </label>
      {items.length > 0 && (
        <div className="document-queue" aria-live="polite">
          <strong>You can navigate away. Keep this tab open until transfers finish.</strong>
          {items.map((item) => (
            <div key={item.id}>
              <span>{item.file.name}</span>
              <span>{item.state}</span>
              {item.issue && <small>{item.issue}</small>}
              {item.retry && <button onClick={() => retry(item.id)}>Retry</button>}
              {item.issue && <button onClick={() => dismiss(item.id)}>Dismiss</button>}
            </div>
          ))}
        </div>
      )}
    </div>
  )
}
