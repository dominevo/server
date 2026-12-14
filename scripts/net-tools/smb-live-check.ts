/**
 * Manual check of the SMB worker against a THROWAWAY Samba container (never CI, never a real NAS).
 *
 *   docker run -d --rm --name smb-check -p 4450:445 dperson/samba -u "alice;pw-throwaway" -s "media;/share;yes;no;no;alice"
 *   npx tsx scripts/net-tools/smb-live-check.ts <python> <password-file> [address] [port]
 *
 * The password is read from a file (never argv or env). Lists, creates, replaces, reads back and
 * removes one file, and prints what each step answered.
 */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { createSmbShareBackend } from '../../packages/addon-net-tools/src/reach/smb.js'
import {
  createSmbWorker,
  spawnPythonWorker,
} from '../../packages/addon-net-tools/src/reach/smb-worker.js'
import type { SmbConnection } from '../../packages/addon-net-tools/src/reach/share-backend.js'

const [python, passwordFile, address = '127.0.0.1', port = '4450'] = process.argv.slice(2)
if (python === undefined || passwordFile === undefined) {
  process.stderr.write('usage: smb-live-check.ts <python> <password-file> [address] [port]\n')
  process.exit(2)
}
const conn: SmbConnection = {
  protocol: 'smb',
  target: { address, port: Number(port), share: 'media' },
  signIn: { username: 'alice', password: readFileSync(passwordFile, 'utf8').trim() },
  signing: 'required',
  encryption: 'if-offered',
  minDialect: 'SMB2',
}
const script = join(import.meta.dirname, '../../packages/addon-net-tools/python/smb_worker.py')
const backend = createSmbShareBackend(
  createSmbWorker({ pythonPath: python, scriptPath: script, spawnWorker: spawnPythonWorker }),
)

async function put(path: string, mode: 'create' | 'replace', body: string): Promise<unknown> {
  const open = await backend.openWrite(conn, path, mode)
  if (open.kind !== 'stream') return open
  open.stream.end(body)
  return open.commit()
}

const report = (step: string, result: unknown): void => {
  process.stdout.write(`${step}: ${JSON.stringify(result)}\n`)
}

report('probe', await backend.probe(conn))
report('list /', await backend.list(conn, '/'))
report('create', await put('/live-check.txt', 'create', 'one'))
report('create again (must be exists)', await put('/live-check.txt', 'create', 'two'))
report('replace', await put('/live-check.txt', 'replace', 'three'))
report('stat', await backend.stat(conn, '/live-check.txt'))
report('remove', await backend.remove(conn, '/live-check.txt', { recursive: false }))
