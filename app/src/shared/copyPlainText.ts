export async function copyPlainText(text: string): Promise<boolean> {
  try {
    if (!navigator.clipboard?.writeText) throw new Error('Clipboard unavailable')
    await navigator.clipboard.writeText(text)
    return true
  } catch { /* HTTP lab hosts need the browser's selection-based copy path. */ }
  const focused = document.activeElement
  const selection = (focused instanceof HTMLTextAreaElement || focused instanceof HTMLInputElement) && focused.selectionStart !== null
    ? {start: focused.selectionStart, end: focused.selectionEnd} : null
  const field = document.createElement('textarea')
  field.value = text
  field.setAttribute('readonly', '')
  field.style.cssText = 'position:fixed;left:-10000px;top:0'
  document.body.append(field)
  let copied = false
  try {
    field.select()
    copied = document.execCommand('copy')
  } catch { /* The caller can offer manual selection. */ }
  finally {
    field.remove()
    if (focused instanceof HTMLElement) focused.focus({preventScroll: true})
    if (selection && (focused instanceof HTMLTextAreaElement || focused instanceof HTMLInputElement)) {
      focused.setSelectionRange(selection.start, selection.end)
    }
  }
  return copied
}
