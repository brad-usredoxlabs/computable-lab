// Directory handles are structured clones local to this Chromium profile.
// No path, directory listing or handle is shared with the CL server.
async function gatherFolder(value) {
  const write = value !== undefined
  const db = await new Promise((resolve, reject) => {
    const req = indexedDB.open('cl-gather-settings', 1)
    req.onupgradeneeded = () => req.result.createObjectStore('settings')
    req.onsuccess = () => resolve(req.result)
    req.onerror = () => reject(req.error)
  })
  try {
    return await new Promise((resolve, reject) => {
      const tx = db.transaction('settings', write ? 'readwrite' : 'readonly')
      const store = tx.objectStore('settings')
      const req = !write ? store.get('folder') : value ? store.put(value, 'folder') : store.delete('folder')
      tx.oncomplete = () => resolve(req.result)
      tx.onabort = () => reject(tx.error)
    })
  } finally {
    db.close()
  }
}
