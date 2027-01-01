import { execFileSync } from 'node:child_process'
import { realpathSync, writeFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
const [, , dir, home, repo] = process.argv
if (!repo) throw Error('Usage: node server/qms-install-hook.mjs existing-main.git private-directory repoId')
const bare = realpathSync(dir),
  root = realpathSync(home)
for (const location of [bare, root]) {
  const stat = statSync(location)
  if (stat.uid !== process.getuid() || stat.mode & 0o077)
    throw Error('Use publisher-owned private directories (0700)')
}
const git = (...args) => execFileSync('git', ['--git-dir', bare, ...args], { encoding: 'utf8' }).trim()
if (
  git('rev-parse', '--is-bare-repository') !== 'true' ||
  git('rev-parse', '--git-path', 'hooks') !== join(bare, 'hooks')
)
  throw Error('Expected bare repository with standard hooks')
git('rev-parse', '--verify', 'refs/heads/main')
const quote = (s) => "'" + s.replaceAll("'", "'\\''") + "'"
const args = [
  process.execPath,
  fileURLToPath(new URL('./qms-verify.mjs', import.meta.url)),
  'receive',
  realpathSync(join(root, 'ledger.db')),
  realpathSync(join(root, 'trust.pem')),
  repo,
]
writeFileSync(join(bare, 'hooks', 'pre-receive'), '#!/bin/sh\nexec ' + args.map(quote).join(' ') + '\n', {
  flag: 'wx',
  mode: 0o700,
})
