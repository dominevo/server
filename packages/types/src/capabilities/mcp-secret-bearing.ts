/** Which hub methods an MCP tool may never read or declare: one predicate for codegen and every client. */

/**
 * Methods that return secret material even though they are `query` and
 * admin-gated: the keychain's plaintext resolver and reveal, a camera's
 * credentials, anything named for a secret. No MCP tool reads them
 * (D783: a tool, like a log line, is not a place a secret may land).
 */
const SECRET_BEARING_ROUTERS: ReadonlySet<string> = new Set(['keychain', 'keychainAdmin'])
const SECRET_BEARING_NAME =
  /secret|password|passphrase|recoverykey|reveal|get\w*credential|jwt|regenerate\w*token|totp|export\w*key|download\w*key/i

export function isSecretBearing(methodPath: string): boolean {
  const [router = '', ...rest] = methodPath.split('.')
  if (SECRET_BEARING_ROUTERS.has(router)) return true
  return SECRET_BEARING_NAME.test(rest.join('.'))
}
