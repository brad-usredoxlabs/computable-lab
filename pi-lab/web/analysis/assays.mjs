import { readFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { parse } from 'csv-parse/sync'

const definitions = {
  lab_qpcr: ['qPCR · Ct and Cq overview', 'qpcr', ['qpcr']],
  lab_mass_spec: ['Mass spectrometry · signal overview', 'mass_spec', ['gc_ms', 'other']],
  lab_flow: ['Flow cytometry · channel overview', 'flow', ['flow']],
}

// Only server-owned templates are executable. Options are data, never Python expressions.
export function assayRequest(name, options, selected) {
  if (!Object.hasOwn(definitions, name)) throw Error('Unknown analysis tool.')
  const [title, script, allowed] = definitions[name]
  const parent = options.parent || selected
  const demo = options.example === true
  if (demo && (options.recordIds?.length || options.parent)) throw Error('Examples cannot use real inputs.')
  if (!demo && !options.recordIds?.length && !parent)
    throw Error('Select an imported table in Analysis or supply measurement record IDs.')
  const fields = {}
  for (const key of ['x', 'y', 'group', 'channel']) {
    const value = options[key]
    if (value === undefined) continue
    if (typeof value !== 'string' || !value.trim() || value.length > 100) throw Error('Invalid field name.')
    fields[key] = value.trim()
  }
  const read = (file) => readFileSync(new URL(file + '.py', import.meta.url), 'utf8')
  const code = [
    '# Descriptive analysis v1 · ' + title,
    'options = ' + JSON.stringify(fields),
    'example = ' + (demo ? 'True' : 'False'),
    read('common'),
    read(script),
  ].join('\n')
  return {
    op: 'run',
    code,
    title: (demo ? 'Synthetic example · ' : '') + title,
    parent: demo ? undefined : parent,
    recordIds: demo ? [] : options.recordIds?.length ? options.recordIds : undefined,
    assay: { name, allowed, demo },
  }
}

export function csvSnapshot(text, format) {
  if (
    typeof text !== 'string' ||
    Buffer.byteLength(text) > 2 * 1024 * 1024 ||
    text.includes('\0') ||
    !['csv', 'tsv'].includes(format)
  )
    throw Error('Select a UTF-8 CSV or TSV file up to 2 MiB.')
  let rows
  try {
    rows = parse(text, {
      bom: true,
      delimiter: format === 'tsv' ? '\t' : ',',
      skip_empty_lines: true,
      trim: true,
      max_record_size: 65536,
      columns: (header) => {
        const keys = header.map((key) => key.trim())
        if (
          !keys.length ||
          keys.length > 100 ||
          new Set(keys.map((k) => k.toLowerCase())).size !== keys.length ||
          keys.some(
            (k) => !k || k.length > 100 || ['_source', '__proto__', 'constructor', 'prototype'].includes(k),
          )
        )
          throw Error()
        return keys
      },
      to: 100001,
    })
  } catch {
    throw Error('Use a delimited file with distinct column names and equal-width rows.')
  }
  if (
    !rows.length ||
    rows.length * Object.keys(rows[0]).length > 100000 ||
    Buffer.byteLength(JSON.stringify(rows)) > 4194304
  )
    throw Error('Provide a smaller nonempty table (up to 100,000 cells and 4 MiB decoded).')
  const revision = createHash('sha256').update(text).digest('hex')
  return { id: 'CSV-' + revision.slice(0, 16), revision, rows, origin: 'upload' }
}
