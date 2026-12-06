import { chmodSync, closeSync, openSync, rmSync, writeSync } from 'node:fs'
import { join } from 'node:path'

const SECRETS_FILE = 'secrets.yaml'
const OWNER_ONLY = 0o600

export function secretsFilePath(configDir: string): string {
  return join(configDir, SECRETS_FILE)
}

/**
 * Write `secrets.yaml` owner-only (D1134). The file is replaced, not appended, and the mode is set
 * after the write as well, so neither the umask nor a looser file left by an older run decides it.
 */
export function writeSecretsFile(configDir: string, content: string): void {
  const file = secretsFilePath(configDir)
  rmSync(file, { force: true })
  const fd = openSync(file, 'wx', OWNER_ONLY)
  try {
    writeSync(fd, content)
  } finally {
    closeSync(fd)
  }
  chmodSync(file, OWNER_ONLY)
}

export function removeSecretsFile(configDir: string): void {
  rmSync(secretsFilePath(configDir), { force: true })
}
