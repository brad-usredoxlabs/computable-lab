/**
 * Pure helper functions for schema-driven forms.
 * Ported from computable-lab/src/ui/FormBuilder.ts.
 */

import type { FieldHint, VisibilityCondition } from '../../types/uiSpec'
import { formatConcentration, type ConcentrationValue } from '../../types/material'

/** Remove $. prefix from a JSONPath string. */
export function stripJsonPath(path: string): string {
  return path.startsWith('$.') ? path.slice(2) : path
}

/** Get a value at a dotted path (e.g. "context.measurement"). */
export function getValueAtPath(obj: Record<string, unknown>, path: string): unknown {
  const parts = stripJsonPath(path).split('.')
  let current: unknown = obj
  for (const part of parts) {
    if (current === null || current === undefined || typeof current !== 'object') {
      return undefined
    }
    current = (current as Record<string, unknown>)[part]
  }
  return current
}

/** Immutably set a value at a dotted path. Returns a new top-level object. */
export function setValueAtPath(
  obj: Record<string, unknown>,
  path: string,
  value: unknown,
): Record<string, unknown> {
  const parts = stripJsonPath(path).split('.')
  if (parts.length === 0) return obj

  const result = { ...obj }
  let current = result

  for (let i = 0; i < parts.length - 1; i++) {
    const part = parts[i]!
    if (!(part in current) || typeof current[part] !== 'object' || current[part] === null) {
      current[part] = {}
    } else {
      current[part] = { ...(current[part] as Record<string, unknown>) }
    }
    current = current[part] as Record<string, unknown>
  }

  const lastPart = parts[parts.length - 1]!
  current[lastPart] = value
  return result
}

/** Evaluate a visibility condition against current form values. */
export function evaluateVisibility(
  condition: VisibilityCondition | undefined,
  values: Record<string, unknown>,
): boolean {
  if (!condition) return true

  const controlValue = getValueAtPath(values, condition.when)

  switch (condition.operator) {
    case 'equals':
      return controlValue === condition.value
    case 'notEquals':
      return controlValue !== condition.value
    case 'in':
      return Array.isArray(condition.value) ? condition.value.includes(controlValue) : false
    case 'notIn':
      return Array.isArray(condition.value) ? !condition.value.includes(controlValue) : true
    case 'exists':
      return controlValue !== undefined && controlValue !== null
    case 'notExists':
      return controlValue === undefined || controlValue === null
    default:
      return true
  }
}

/** Check if a field hint says the field is hidden. */
export function isFieldHidden(field: FieldHint): boolean {
  return field.hidden === true || field.widget === 'hidden'
}

/** Check if a field hint says the field is read-only (handles both YAML conventions). */
export function isFieldReadonly(field: FieldHint): boolean {
  return field.readOnly === true || field.readonly === true || field.widget === 'readonly'
}

/** Extract the JSON Schema fragment at a dotted path. */
export function getSchemaFragment(
  schema: Record<string, unknown>,
  path: string,
): Record<string, unknown> | undefined {
  const parts = stripJsonPath(path).split('.')
  let current: Record<string, unknown> | undefined = schema

  for (const part of parts) {
    if (!current) return undefined
    const properties = current.properties as Record<string, unknown> | undefined
    if (properties && properties[part]) {
      current = properties[part] as Record<string, unknown>
      continue
    }
    // Check array items
    if (current.items) {
      const items = current.items as Record<string, unknown>
      const itemProps = items.properties as Record<string, unknown> | undefined
      if (itemProps && itemProps[part]) {
        current = itemProps[part] as Record<string, unknown>
        continue
      }
    }
    return undefined
  }

  return current
}

/** Infer a human-readable label from a camelCase/kebab path segment. */
export function inferLabel(path: string): string {
  const last = stripJsonPath(path).split('.').pop() || path
  return last
    .replace(/([A-Z])/g, ' $1')
    .replace(/[_-]/g, ' ')
    .replace(/^./, (c) => c.toUpperCase())
    .trim()
}

export function formatComputedConcentration(
  concentration?: ConcentrationValue | null,
  unknown = false,
): string | null {
  if (unknown) return 'unknown'
  return formatConcentration(concentration)
}

export function formatComputedCount(count?: number | null): string | null {
  if (typeof count !== 'number' || !Number.isFinite(count)) return null
  return `${new Intl.NumberFormat('en-US', { maximumFractionDigits: 2 }).format(count)} count`
}

/**
 * CELLRATE-1 — the ONE home of the per-well cell-total display grammar
 * (spec §5.3). Derivation is DISPLAY truth over declared data: the stored
 * event keeps what the scientist declared (the compiler performs no
 * arithmetic — pinned server-side in simpleVerbsCountRate.test.ts); this
 * helper is the only place that multiplies a DECLARED rate by a DECLARED
 * volume, and only to LABEL the result derived. A declared-absolute count is
 * never multiplied (that would reproduce the 100x disease in the display
 * layer); an ambiguous bare count says `absolute, unverified` — no invented
 * unit. The unit SET stays schema DATA (the wire count arm +
 * concentration.schema.yaml); this helper reads the declared unit's structure
 * (a per-volume unit is `numerator/denominator`) and never converts: a rate
 * whose denominator differs from the well volume unit shows the rate honestly
 * with the total unknown.
 * Cross-reference (same invariant family, different plane): MIXFRAC-1's
 * config/drafting/composition-fraction-convention.yaml owns compile-time
 * fraction-sum policy; this helper owns display derivation only.
 */
const WELL_VOLUME_UNIT = 'uL'

export function describeCellTotal(input: {
  count?: number
  rate?: ConcentrationValue
  density?: ConcentrationValue
  volume_uL?: number
  volume_unit?: string
}): string | null {
  const count = typeof input.count === 'number' && Number.isFinite(input.count) ? input.count : undefined
  const rate = input.rate ?? input.density
  const declaredVolume =
    typeof input.volume_uL === 'number' && Number.isFinite(input.volume_uL) && input.volume_uL > 0
      ? input.volume_uL
      : undefined
  if (count === undefined && rate === undefined) return null

  const nf = new Intl.NumberFormat('en-US', { maximumFractionDigits: 2 })

  if (rate !== undefined && typeof rate.value === 'number' && Number.isFinite(rate.value) && rate.unit) {
    const unitParts = rate.unit.split('/')
    const denominator = unitParts.length === 2 ? unitParts[1] : undefined
    const volumeUnit = input.volume_unit ?? WELL_VOLUME_UNIT
    if (denominator !== undefined && declaredVolume !== undefined && denominator === volumeUnit) {
      const total = rate.value * declaredVolume
      const derivation = `${nf.format(rate.value)}/${denominator} x ${nf.format(declaredVolume)} ${volumeUnit}`
      if (count !== undefined) {
        const roundingError = Number.EPSILON * Math.max(1, Math.abs(count), Math.abs(total)) * 8
        if (Math.abs(count - total) <= roundingError) return `${nf.format(total)}/well = ${derivation} (derived)`
        // Two DECLARED numbers disagree: show BOTH and flag the mismatch via
        // the count_estimate honesty idiom — a silent pick is forbidden.
        return `${nf.format(count)} · absolute, unverified · ${derivation} (derived ${nf.format(total)})`
      }
      return `${nf.format(total)}/well = ${derivation} (derived)`
    }
    // Rate declared but the total is not derivable (no volume, or the
    // denominators differ — NO conversion happens here): show the rate honestly.
    return `${nf.format(rate.value)} ${rate.unit} · per-well total unknown`
  }

  if (count !== undefined && declaredVolume !== undefined) {
    // Ambiguous bare count with a stated volume: exactly the OQ-3 wording.
    return `${nf.format(count)} · absolute, unverified`
  }
  return null
}

export function formatScientificStateSummary(componentCount: number, totalVolumeLabel: string): string {
  return `${componentCount} component${componentCount === 1 ? '' : 's'} · ${totalVolumeLabel} total`
}
