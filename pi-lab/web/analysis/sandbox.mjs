import { spawn } from 'node:child_process'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'

const base = fileURLToPath(new URL('.', import.meta.url))
const packages = join(homedir(), '.local/share/pi-lab/analysis/packages')
const python = join(homedir(), '.local/share/uv/python/cpython-3.12-linux-x86_64-gnu')
const libs = [
  'ld-linux-x86-64.so.2',
  'libc.so.6',
  'libm.so.6',
  'libdl.so.2',
  'libgcc_s.so.1',
  'libstdc++.so.6',
  'libpthread.so.0',
  'librt.so.1',
  'libz.so.1',
  'libseccomp.so.2',
  'libffi.so.8',
  'libexpat.so.1',
  'liblzma.so.5',
  'libbz2.so.1',
  'libcrypto.so.3',
  'libssl.so.3',
  'libutil.so.1',
]
const args = [
  '--as=1610612736',
  '--cpu=20',
  '--nofile=96',
  '--core=0',
  '--fsize=16777216',
  '--',
  '/usr/bin/bwrap',
  '--unshare-all',
  '--unshare-user',
  '--disable-userns',
  '--die-with-parent',
  '--new-session',
  '--cap-drop',
  'ALL',
  '--ro-bind',
  python,
  '/python',
  '--ro-bind',
  packages,
  '/packages',
  '--ro-bind',
  join(base, 'runner.py'),
  '/runner.py',
  ...libs.flatMap((lib) => ['--ro-bind', '/usr/lib/' + lib, '/lib/' + lib]),
  '--symlink',
  'lib',
  '/lib64',
  '--setenv',
  'LD_LIBRARY_PATH',
  '/lib',
  '--dev-bind',
  '/dev/null',
  '/dev/null',
  '--size',
  '67108864',
  '--tmpfs',
  '/tmp',
  '--remount-ro',
  '/',
  '--chdir',
  '/tmp',
  '--',
  '/python/bin/python3.12',
  '-IBS',
  '/runner.py',
]
const hash = (data) => createHash('sha256').update(data).digest('hex')
export function environment() {
  const lock = readFileSync(join(base, 'requirements.txt'), 'utf8')
  return {
    python: readFileSync(join(python, 'include/python3.12/patchlevel.h'), 'utf8').match(
      /#define PY_VERSION\s+"([^"]+)"/,
    )?.[1],
    packages: lock.match(/^[\w-]+==[^\s]+/gm),
    lock: hash(lock),
    runner: hash(readFileSync(join(base, 'runner.py'))),
  }
}

let active = 0
export async function sandbox(input, signal) {
  if (active >= 2) throw Error('Both analysis slots are busy. Retry shortly.')
  active++
  try {
    return await new Promise((resolve, reject) => {
      const child = spawn('/usr/bin/prlimit', args, {
        env: {
          HOME: '/tmp',
          MPLCONFIGDIR: '/tmp/mpl',
          OPENBLAS_NUM_THREADS: '1',
          OMP_NUM_THREADS: '1',
          TZ: 'UTC',
          LANG: 'C.UTF-8',
        },
        signal,
        timeout: 30000,
        killSignal: 'SIGKILL',
      })
      let size = 0,
        err = ''
      const data = []
      child.stdin.on('error', () => {})
      child.on('error', reject)
      child.stdout.on('data', (chunk) => {
        size += chunk.length
        if (size > 8 * 1024 * 1024) child.kill('SIGKILL')
        else data.push(chunk)
      })
      child.stderr.on('data', (chunk) => {
        if (err.length < 3000) err += chunk.toString().slice(0, 3000)
      })
      child.on('close', (status) => {
        if (status !== 0)
          return reject(
            Error(err.slice(-1500) || 'Analysis stopped. Check CPU, memory, time or output limits.'),
          )
        try {
          const result = JSON.parse(Buffer.concat(data).toString())
          if (result?.error) throw Error(String(result.error).slice(0, 3000))
          resolve(result)
        } catch (e) {
          reject(e)
        }
      })
      child.stdin.end(JSON.stringify(input))
    })
  } finally {
    active--
  }
}
