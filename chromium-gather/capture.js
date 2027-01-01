const cl = 'http://computable:5223'
const tabId = Number(location.hash.slice(1))
const $ = (selector) => document.querySelector(selector)
const choices = []
const max = 128 * 1024 * 1024
const clean = (raw) => {
  const url = new URL(raw)
  if (!/^https?:$/.test(url.protocol) || url.username || url.password)
    throw Error('Open an HTTP or HTTPS page first.')
  return url.origin + url.pathname
}
const filename = (name) => name.replace(/[^a-zA-Z0-9_. -]/g, '_').slice(-170) || 'source'

// Runs only in the user-invoked active tab, in Chromium's isolated world.
function readPage() {
  const meta = (name) => document.querySelector('meta[name="' + name + '" i]')?.content
  const doi = meta('citation_doi') || meta('dc.identifier')
  const links = new Map()
  function add(raw, label, pdf = false) {
    if (!raw || raw.startsWith('#') || links.size >= 30) return
    try {
      const url = new URL(raw, document.baseURI)
      if (url.protocol !== 'https:' || url.username || url.password) return
      url.hash = ''
      const supplement =
        /supplement|supporting (information|data|material)|additional file|[._/-](mmc|esm|moesm|supp)\d+/i.test(
          label + ' ' + url.pathname,
        )
      if (
        !pdf &&
        !supplement &&
        !/download (full[- ]text )?pdf|view pdf|^pdf$/i.test(label) &&
        !url.pathname.toLowerCase().endsWith('.pdf')
      )
        return
      if (!links.has(url.href)) links.set(url.href, { url: url.href, label: label.slice(0, 100), supplement })
    } catch {}
  }
  add(meta('citation_pdf_url'), 'Article PDF', true)
  for (const link of document.querySelectorAll('a[href]'))
    add(
      link.getAttribute('href'),
      (link.innerText || link.title || link.getAttribute('aria-label') || '').trim(),
    )
  return {
    selection: getSelection()?.toString().slice(0, 1000000),
    text: (document.querySelector('article') || document.body)?.innerText?.slice(0, 1000000),
    doi,
    links: [...links.values()],
    pdf: document.contentType === 'application/pdf',
  }
}
function option(label, value, checked = false) {
  const row = document.createElement('label'),
    box = document.createElement('input')
  box.type = 'checkbox'
  box.checked = checked
  row.append(box, document.createTextNode(label))
  $('#choices').append(row)
  if (value.text) {
    const detail = document.createElement('details'),
      summary = document.createElement('summary'),
      preview = document.createElement('pre')
    summary.textContent = 'Preview text'
    preview.textContent = value.text
    detail.append(summary, preview)
    $('#choices').append(detail)
  }
  choices.push({ box, value })
}
// The viewer and the extension have different cache partitions. Read only
// the selected tab's own document, without making another network request.
async function cachedPdf(expected) {
  if (location.href !== expected || document.contentType !== 'application/pdf') return null
  const response = await fetch(location.href, {
    mode: 'same-origin',
    cache: 'only-if-cached',
    credentials: 'include',
    signal: AbortSignal.timeout(8000),
  })
  // Bound the base64 result below Chromium's extension message limit.
  const limit = 40 * 1024 * 1024
  if (response.status !== 200 || !response.body || Number(response.headers.get('content-length')) > limit)
    return null
  const reader = response.body.getReader(),
    chunks = []
  let size = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    if ((size += value.length) > limit) {
      await reader.cancel()
      return null
    }
    chunks.push(value)
  }
  const blob = new Blob(chunks)
  if (!(await blob.slice(0, 512).text()).trimStart().startsWith('%PDF-')) return null
  const fileReader = new FileReader()
  return new Promise((resolve, reject) => {
    fileReader.onload = () => resolve(fileReader.result.split(',')[1])
    fileReader.onerror = () => reject(fileReader.error)
    fileReader.readAsDataURL(blob)
  })
}
async function download(item) {
  if (item.current && item.documentId) {
    const cached = await chrome.scripting
      .executeScript({
        target: { tabId, documentIds: [item.documentId] },
        func: cachedPdf,
        args: [item.url],
      })
      .then((r) => r[0]?.result)
      .catch(() => null)
    if (cached) return new File([Uint8Array.fromBase64(cached)], item.name, { type: 'application/pdf' })
  }
  const response = await fetch(item.url, {
    credentials: 'include',
    referrerPolicy: 'no-referrer',
    cache: 'force-cache',
    signal: AbortSignal.timeout(60000),
  }).catch((error) => {
    throw Error(
      error.name === 'TimeoutError' ? 'The download timed out.' : 'Chromium could not reach the file.',
    )
  })
  if (response.status !== 200) throw Error('The file host returned HTTP ' + response.status + '.')
  if (!response.body) throw Error('The host returned an empty response.')
  if (Number(response.headers.get('content-length')) > max) throw Error('The download exceeds 128 MiB.')
  const reader = response.body.getReader(),
    chunks = []
  let size = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    if ((size += value.length) > max) {
      await reader.cancel()
      throw Error('The download exceeds 128 MiB.')
    }
    chunks.push(value)
  }
  const blob = new Blob(chunks, { type: response.headers.get('content-type') || '' })
  const prefix = (await blob.slice(0, 512).text()).trimStart()
  if (
    !size ||
    /html|javascript/i.test(blob.type) ||
    /^<(?:!doctype html|html|script|head|body)/i.test(prefix)
  )
    throw Error(!size ? 'The file was empty.' : 'The host returned a web page instead of a file.')
  const pdf = prefix.startsWith('%PDF-')
  if (!pdf && (!item.supplement || /\.pdf$/i.test(item.name)))
    throw Error('The response was not a valid PDF.')
  return new File([blob], item.name + (pdf && !/\.pdf$/i.test(item.name) ? '.pdf' : ''), { type: blob.type })
}
async function start() {
  const tab = await chrome.tabs.get(tabId)
  const source = clean(tab.url)
  const trip = (await chrome.storage.session.get('trip-' + tabId))['trip-' + tabId]
  const frame = await chrome.scripting
    .executeScript({ target: { tabId }, func: readPage })
    .then((r) => r[0])
    .catch(() => null)
  const page = frame?.result
  if ((await chrome.tabs.get(tabId)).url !== tab.url)
    throw Error('The page changed. Reopen Gather on the new page.')
  const pdf = page?.pdf || /\.pdf(?:[?#]|$)|\/pdfft(?:[?#]|$)/i.test(tab.url)
  const title = pdf ? 'PDF document' : (tab.title || new URL(source).hostname).split('?')[0].slice(0, 200)
  $('#title').textContent = title
  $('#host').textContent = new URL(source).host
  $('#context').hidden = !trip
  if (pdf && source.startsWith('https:'))
    option(
      'Current PDF',
      {
        current: true,
        documentId: frame?.documentId,
        url: tab.url,
        name: filename(source.split('/').pop() || 'article.pdf').replace(/(?:\.pdf)?$/i, '.pdf'),
      },
      true,
    )
  if (!pdf) {
    if (page?.selection)
      option('Selected text', { text: page.selection, name: filename(title) + ' excerpt.txt' }, true)
    if (page?.text) option('Page text', { text: page.text, name: filename(title) + '.txt' }, !page.selection)
    if (/^10\.\d{4,9}\/\S+$/i.test(page?.doi))
      option('Publication · ' + page.doi, { doi: page.doi }, !page?.selection && !page?.text)
    option(
      'Page link (without query parameters)',
      { link: source },
      !page?.text && !page?.selection && !page?.doi,
    )
    for (const link of page?.links || []) {
      const u = new URL(link.url)
      const name = filename(u.pathname.split('/').pop() || 'download')
      option((link.supplement ? 'Supplement · ' : 'PDF · ') + (link.label || name) + ' (' + u.host + ')', {
        ...link,
        name,
      })
    }
  }
  const form = $('form')
  form.hidden = false
  const picker = $('#files')
  const submit = $('button[type=submit]')
  const isPrinted = pdf ? setupPrint(tab, frame, picker, submit) : () => false
  const current = choices.find((c) => c.value.current)
  picker.onchange = () => {
    if (current && [...picker.files].some((f) => /\.pdf$/i.test(f.name))) {
      current.box.checked = false
      $('#status').textContent = 'Using your local PDF. The original Gather context is preserved.'
    } else $('#status').textContent = ''
  }
  document.addEventListener('dragover', (e) => e.preventDefault())
  document.addEventListener('drop', (e) => {
    e.preventDefault()
    if (!e.dataTransfer.files.length || submit.disabled) return
    picker.files = e.dataTransfer.files
    picker.dispatchEvent(new Event('change'))
  })
  form.onsubmit = async (e) => {
    e.preventDefault()
    const selected = choices.filter((c) => c.box.checked).map((c) => c.value)
    const files = [...$('#files').files]
    if (selected.length + files.length > 100) {
      $('#status').textContent = 'Choose at most 100 items per batch.'
      return
    }
    if (!selected.length && !files.length) {
      $('#status').textContent = 'Choose something to bring back.'
      return
    }
    submit.disabled = true
    let popup
    try {
      const origins = [...new Set(selected.filter((i) => i.url).map((i) => new URL(i.url).origin + '/*'))]
      if (origins.length && !(await chrome.permissions.request({ origins })))
        throw Error('Site access declined. Uncheck the link and choose a downloaded file.')
      $('#status').textContent = 'Preparing selected items…'
      const items = []
      let total = 0
      for (const data of [...selected, ...files.map((file) => ({ file }))]) {
        let file = data.file
        if (data.url)
          file = await download(data).catch((error) => {
            throw Error(
              error.message +
                (data.current
                  ? ' Save the PDF in Chromium, then drop it here or use Add downloaded files.'
                  : ' Uncheck the link for ' + data.name + ' and choose a downloaded copy.'),
            )
          })
        if (data.text) file = new File([data.text], data.name, { type: 'text/plain' })
        if (file && (!file.size || (total += file.size) > max))
          throw Error('Select nonempty files totalling at most 128 MiB.')
        items.push({
          source: data.url ? clean(data.url) : source,
          file,
          doi: data.doi,
          link: data.link,
          supplement: data.supplement,
          ...(isPrinted(file) ? { acquisition: 'browser-print' } : {}),
        })
      }
      const nonce = crypto.randomUUID()
      popup = window.open(cl + '/gather#capture=' + nonce, '_blank')
      if (!popup) throw Error('Allow opening the Gather tab and try again.')
      const ready = (e) => {
        if (e.origin !== cl || e.source !== popup || e.data?.nonce !== nonce) return
        if (e.data.type === 'cl-ready') popup.postMessage({ type: 'cl-capture', nonce, trip, items }, cl)
        if (e.data.type === 'cl-received') {
          window.removeEventListener('message', ready)
          clearTimeout(timer)
          window.close()
        }
      }
      window.addEventListener('message', ready)
      const timer = setTimeout(() => {
        window.removeEventListener('message', ready)
        $('#status').textContent = 'No reply from Gather. Check that CL is running and try again.'
        submit.disabled = false
      }, 30000)
    } catch (error) {
      $('#status').textContent = error.message
      submit.disabled = false
    }
  }
}
start().catch(() => {
  $('#title').textContent = 'Open a web page or PDF and click Gather again.'
})
