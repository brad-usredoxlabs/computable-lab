import { parse } from 'yaml'
import policyRaw from '../../../config/drafting/deck-review.yaml?raw'

export const unknownCapacityPolicy = (parse(policyRaw) as { unknownCapacity: {
  label: string
  code: 'UNKNOWN_WELL_CAPACITY'
  severity: 'warning' | 'info' | 'error'
  message: string
} }).unknownCapacity

if (!unknownCapacityPolicy?.label || !unknownCapacityPolicy.message || !unknownCapacityPolicy.code) {
  throw new Error('config/drafting/deck-review.yaml must declare unknownCapacity presentation and diagnostic.')
}
