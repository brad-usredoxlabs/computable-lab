import { ScientificMarkdown } from '../../../shared/ai/ScientificMarkdown'
import type { WidgetProps } from './types'

export function MarkdownWidget({ field, value, onChange, readOnly, disabled, errors, compact }: WidgetProps) {
  const strVal = value == null ? '' : String(value)

  if (readOnly) {
    return (
      <div className={`text-gray-900 ${compact ? 'text-xs' : 'text-sm'} leading-snug`}>
        {strVal ? <ScientificMarkdown text={strVal}/> : <span className="text-gray-300 italic">—</span>}
      </div>
    )
  }

  return (
    <textarea
      value={strVal}
      onChange={(e) => onChange(e.target.value)}
      placeholder={field.placeholder}
      disabled={disabled}
      rows={compact ? 2 : 4}
      className={`w-full border rounded outline-none resize-y font-mono focus:ring-1 focus:ring-blue-300 focus:border-blue-400 ${
        errors?.length ? 'border-red-300' : 'border-gray-300'
      } ${disabled ? 'bg-gray-50 text-gray-500' : ''} ${compact ? 'text-xs py-1 px-2' : 'text-sm py-1.5 px-2.5'}`}
    />
  )
}
