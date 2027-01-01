import Database from 'better-sqlite3'
import { generateKeyPairSync } from 'node:crypto'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join, isAbsolute } from 'node:path'
const [, , root, file] = process.argv
if (!root || !file || !isAbsolute(root))
  throw Error('Usage: node server/qms-init.mjs /absolute/new/private-directory reviewed-roles.json')
const roles = JSON.parse(readFileSync(file, 'utf8'))
if (
  !Object.entries(roles).length ||
  Object.entries(roles).some(
    ([id, list]) =>
      !/^USR-[\w-]+$/.test(id) ||
      !Array.isArray(list) ||
      list.some((r) => !['author', 'reviewer', 'approver', 'auditor'].includes(r)),
  )
)
  throw Error('Invalid controlled authority roster')
process.umask(0o077)
mkdirSync(root, { mode: 0o700 })
const { privateKey, publicKey } = generateKeyPairSync('ed25519')
const write = (name, value) => writeFileSync(join(root, name), value, { flag: 'wx', mode: 0o600 })
write('publisher.pem', privateKey.export({ format: 'pem', type: 'pkcs8' }))
write('trust.pem', publicKey.export({ format: 'pem', type: 'spki' }))
write('roles.json', JSON.stringify(roles))
const db = new Database(join(root, 'ledger.db'))
db.exec(`CREATE TABLE journal(seq INTEGER PRIMARY KEY, receipt TEXT NOT NULL);
CREATE TRIGGER immutable_update BEFORE UPDATE ON journal BEGIN SELECT RAISE(ABORT,'immutable'); END;
CREATE TRIGGER immutable_delete BEFORE DELETE ON journal BEGIN SELECT RAISE(ABORT,'immutable'); END;`)
db.close()
console.log(publicKey.export({ format: 'pem', type: 'spki' }))
