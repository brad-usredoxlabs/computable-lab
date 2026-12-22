// Run in a terminal as the same OS user as the API. No transcript on disk.
import { createServer } from 'node:net'
import { chmodSync } from 'node:fs'
import { join } from 'node:path'

const actor = process.argv[2]
if (!process.stdout.isTTY || !actor || !/^[\w-]+$/.test(actor)) {
  throw new Error('Run node scripts/qwen-monitor.mjs USER_ID in a terminal')
}
const path = join(process.env.XDG_RUNTIME_DIR || '/run/user/' + process.getuid(), 'cl-qwen-output-' + actor + '.sock')
const server = createServer(socket => {
  console.log('\n── Connected to Qwen chat ──')
  socket.setEncoding('utf8')
  socket.on('data', text => {
    // Strip terminal controls even when the model emits escape sequences.
    process.stdout.write(text.replace(/[\x00-\x09\x0b-\x1f\x7f-\x9f]/g, ''))
  })
  socket.on('error', () => console.log('\nStream interrupted'))
  socket.on('close', () => console.log('\n── Disconnected · waiting for next chat ──'))
})
server.listen(path, () => {
  chmodSync(path, 0o600)
  console.log('Qwen live output · ' + actor + ' · waiting for chat')
})
for (const signal of ['SIGINT','SIGTERM','SIGHUP']) {
  process.on(signal, () => { server.close(); process.exit() })
}
