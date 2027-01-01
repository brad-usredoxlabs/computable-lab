// A short, nonrecursive scan also works on Chromium builds without FileSystemObserver.
// Only snapshot metadata until a new or replaced PDF has finished writing.
async function pdfSnapshot(directory) {
  const rows = new Map()
  for await (const handle of directory.values()) {
    if (handle.kind !== 'file' || !handle.name.toLowerCase().endsWith('.pdf')) continue
    try {
      const file = await handle.getFile()
      rows.set(file.name, { file, stamp: file.size + '-' + file.lastModified })
    } catch (error) {
      if (error.name !== 'NotFoundError') throw error
    }
  }
  return rows
}

async function waitForPrint(directory, baseline, signal, progress) {
  const deadline = Date.now() + 300000
  let previous = new Map()
  while (!signal.aborted && Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, 1000))
    if (signal.aborted) break
    const snapshot = await pdfSnapshot(directory)
    const changed = [...snapshot.values()].filter(
      ({ file, stamp }) => baseline.get(file.name)?.stamp !== stamp,
    )
    const ready = []
    for (const { file, stamp } of changed) {
      if (!file.size || previous.get(file.name)?.stamp !== stamp) continue
      if (file.size > 50 * 1024 * 1024) {
        progress('The PDF is larger than 50 MiB. Save a smaller copy or stop waiting.')
        continue
      }
      try {
        const head = await file.slice(0, 512).text()
        const tail = await file.slice(-2048).text()
        if (head.trimStart().startsWith('%PDF-') && tail.includes('%%EOF')) ready.push(file)
        else progress('Waiting for a complete PDF in ' + directory.name + '…')
      } catch (error) {
        if (error.name !== 'NotReadableError' && error.name !== 'NotFoundError') throw error
      }
    }
    if (ready.length && changed.every(({ file, stamp }) => previous.get(file.name)?.stamp === stamp))
      return ready
    previous = snapshot
  }
  if (!signal.aborted) throw Error('Stopped after five minutes. You can still drop the saved PDF here.')
  return []
}

function setupPrint(tab, frame, picker, submit) {
  const panel = $('#printPanel'),
    print = $('#print'),
    showPdf = $('#showPdf'),
    progress = $('#progress'),
    candidates = $('#candidates')
  panel.hidden = false
  let folder,
    active,
    printed,
    installing = false
  const message = (text) => (progress.textContent = text)
  async function refresh() {
    folder = await gatherFolder()
    $('#folderName').textContent = folder?.name || 'No folder selected'
  }
  refresh().catch(() => message('Cannot load the Gather folder. Open settings to choose it again.'))
  $('#settings').onclick = () => chrome.runtime.openOptionsPage()
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === 'session' && changes.folderChanged) {
      active?.abort()
      void refresh()
    }
  })
  window.addEventListener('pagehide', () => active?.abort())
  picker.addEventListener('change', () => {
    if (!installing) active?.abort()
    printed = undefined
    candidates.replaceChildren()
    message('')
  })
  async function use(file, signal) {
    try {
      const bytes = await file.arrayBuffer()
      if (signal.aborted) return
      const transfer = new DataTransfer()
      transfer.items.add(
        new File([bytes], file.name, { type: 'application/pdf', lastModified: file.lastModified }),
      )
      picker.files = transfer.files
      installing = true
      picker.dispatchEvent(new Event('change'))
      installing = false
      printed = picker.files[0]
      $('#status').textContent = ''
      message('Printed copy ready · ' + file.name + '. Check the filename before sending.')
      submit.focus()
    } catch {
      message('The file changed. Drop the finished PDF here.')
    }
  }
  async function focusPdf() {
    const current = await chrome.tabs.get(tab.id)
    if (current.url !== tab.url) throw Error('The tab changed. Reopen Gather from the PDF.')
    await chrome.tabs.update(tab.id, { active: true })
    await chrome.windows.update(current.windowId, { focused: true })
  }
  showPdf.onclick = () => focusPdf().catch(() => message('Reopen Gather from the PDF tab.'))
  print.onclick = async () => {
    if (active) {
      active.abort()
      return
    }
    if (!folder) {
      await chrome.runtime.openOptionsPage()
      return
    }
    const directory = folder
    const run = new AbortController()
    active = run
    submit.disabled = true
    print.textContent = 'Stop waiting'
    candidates.replaceChildren()
    $('#status').textContent = ''
    message('Checking the Gather folder…')
    try {
      if ((await directory.requestPermission({ mode: 'read' })) !== 'granted')
        throw Error('Choose your Gather folder again to allow read access.')
      await navigator.locks.request('cl-print', { ifAvailable: true }, async (lock) => {
        if (!lock) throw Error('Another Gather window is waiting for a PDF. Finish that capture first.')
        const baseline = await pdfSnapshot(directory)
        if (run.signal.aborted) return
        showPdf.hidden = false
        message(
          'No new PDF yet. If print preview didn’t open, return to the PDF tab and press Ctrl+P. ' +
            'Choose Save as PDF, click Save, then select “' +
            directory.name +
            '” on this computer and confirm. Gather checks this folder for five minutes.',
        )
        await focusPdf()
        if (run.signal.aborted) return
        // A successful injection does not guarantee a print dialog. Keep the manual
        // instructions visible and watch even if print() blocks until the dialog closes.
        if (frame?.documentId) {
          void chrome.scripting
            .executeScript({
              target: { tabId: tab.id, documentIds: [frame.documentId] },
              func: () => window.print(),
            })
            .catch(() => {
              if (active === run && !run.signal.aborted)
                message(
                  'Press Ctrl+P in the PDF tab. Choose Save as PDF, click Save, then save in “' +
                    directory.name +
                    '” on this computer.',
                )
            })
        }
        const files = await waitForPrint(directory, baseline, run.signal, message)
        if (run.signal.aborted || !files.length) return
        if (files.length === 1) await use(files[0], run.signal)
        else {
          message('Several PDFs changed. Choose the one you printed.')
          for (const file of files) {
            const button = document.createElement('button')
            button.className = 'secondary'
            button.textContent = file.name
            button.onclick = () => use(file, run.signal)
            candidates.append(button)
          }
        }
        await chrome.windows
          .getCurrent()
          .then((w) => chrome.windows.update(w.id, { focused: true }))
          .catch(() => {})
      })
    } catch (error) {
      message(
        error instanceof DOMException
          ? 'Cannot read the folder. Choose it again in settings.'
          : error.message,
      )
    } finally {
      if (run.signal.aborted) message('Stopped watching the folder.')
      showPdf.hidden = true
      active = undefined
      submit.disabled = false
      print.textContent = 'Print to Gather'
    }
  }
  return (file) => !!printed && file === printed
}
