// Only on the local CL site. Do not pass lab context through publisher URLs.
if (location.origin === 'http://computable:5223') {
  document.addEventListener('click', (event) => {
    if (
      location.pathname === '/settings' &&
      event.isTrusted &&
      event.target.closest?.('[data-cl-gather-settings]') &&
      chrome.runtime.id
    ) {
      event.preventDefault()
      chrome.runtime.sendMessage({ settings: true })
    }
  }, true)
  document.addEventListener('click', (event) => {
    const link = event.target.closest?.('a[data-gather-item]')
    if (
      location.pathname !== '/gather' ||
      !event.isTrusted ||
      !link ||
      !chrome.runtime.id ||
      event.button ||
      event.ctrlKey ||
      event.metaKey ||
      event.shiftKey ||
      event.altKey
    )
      return
    event.preventDefault()
    chrome.runtime
      .sendMessage({ open: link.href, item: link.dataset.gatherItem, batch: link.dataset.gatherBatch })
      .catch(() => window.open(link.href, '_blank', 'noopener,noreferrer'))
  })
}
