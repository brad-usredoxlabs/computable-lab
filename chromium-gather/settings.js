const statusLine = document.querySelector('#folder')
const forget = document.querySelector('#forget')
async function showFolder() {
  const folder = await gatherFolder()
  statusLine.textContent = folder ? 'Selected folder · ' + folder.name : 'No folder selected'
  forget.hidden = !folder
}
async function save(folder) {
  await gatherFolder(folder)
  await chrome.storage.session.set({ folderChanged: Date.now() })
  await showFolder()
}
document.querySelector('#choose').onclick = async () => {
  try {
    const dir = await window.showDirectoryPicker({ id: 'cl-gather', startIn: 'downloads', mode: 'read' })
    await save(dir)
  } catch (error) {
    if (error.name !== 'AbortError')
      statusLine.textContent =
        'Could not select that folder. Choose a dedicated subfolder and allow read access.'
  }
}
forget.onclick = () => save(null)
showFolder().catch(() => (statusLine.textContent = 'Cannot read folder settings in this profile.'))
