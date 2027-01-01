const key = (id) => 'trip-' + id
chrome.runtime.onMessage.addListener((msg, sender, respond) => {
  if (sender.origin === 'http://computable:5223' && msg.settings === true) {
    chrome.runtime.openOptionsPage()
    return
  }
  if (
    sender.origin !== 'http://computable:5223' ||
    !/^https?:\/\//i.test(msg.open) ||
    ![msg.batch, msg.item].every((x) => /^[a-z0-9-]{16,80}$/i.test(x))
  )
    return
  chrome.tabs
    .create({ url: msg.open })
    .then((tab) =>
      chrome.storage.session.set({
        [key(tab.id)]: { batch: msg.batch, item: msg.item },
      }),
    )
    .then(() => respond(true))
  return true
})
chrome.tabs.onCreated.addListener(async (tab) => {
  if (!tab.openerTabId) return
  const parent = key(tab.openerTabId)
  const context = (await chrome.storage.session.get(parent))[parent]
  if (context) await chrome.storage.session.set({ [key(tab.id)]: context })
})
chrome.tabs.onRemoved.addListener((id) => chrome.storage.session.remove(key(id)))
chrome.action.onClicked.addListener((tab) => {
  if (!tab.id) return
  chrome.windows.create({
    url: chrome.runtime.getURL('capture.html#' + tab.id),
    type: 'popup',
    width: 500,
    height: 660,
  })
})
