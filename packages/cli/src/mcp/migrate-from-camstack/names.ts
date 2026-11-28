/**
 * The ONE place the old product name lives (planning#757, step 3).
 *
 * This folder is a one-shot migration tool: it is the only code in the product
 * that names the old identifiers, it carries no compatibility logic for the
 * server, and it is deleted a week after the last node has migrated. Keep it
 * self-contained: nothing outside `packages/cli/src/mcp/migrate-from-camstack/`
 * imports from here except the one registration line in `mcp/server.ts`.
 *
 * Spec table: old -> new, and where each is PERSISTED. The rule for every row
 * is `scripts/rename/dominevo.ts --layer 2` (`renamedPath` for file names, the
 * `LAYER2_RULES` casings for text); the crypto rows are read from the code the
 * rename changed (git: d6ac1ba68 and 7dd3be219).
 *
 * | old                                          | new                               | persisted in                              |
 * | -------------------------------------------- | --------------------------------- | ----------------------------------------- |
 * | `addons-data/sqlite-settings/camstack.db`    | `dominevo.db` (+ -wal, -shm)      | the settings engine's main file           |
 * | `camstack.db.pre-migration/`                 | `dominevo.db.pre-migration/`      | per-migration snapshots                   |
 * | `tls/camstack.{crt,key}`, `camstack-ca.*`    | `tls/dominevo.*`, `dominevo-ca.*` | hub leaf and local CA files               |
 * | `addons/@camstack/<addon>/`                  | `addons/@dominevo/<addon>/`       | installed addon copies                    |
 * | `addons/.backups/@camstack/`                 | `addons/.backups/@dominevo/`      | per-addon rollback copies                 |
 * | `addons/manifest.json` keys + `name`         | `@dominevo/...`                   | the install ledger                        |
 * | `<addon>/package.json` `camstack` key, scope | `dominevo`, `@dominevo/`          | the manifest the loader reads             |
 * | `.camstack-seed-version`                     | `.dominevo-seed-version`          | container seed marker                     |
 * | `.camstack-native-deps-installed`            | `.dominevo-native-deps-installed` | per-addon native deps marker              |
 * | `.camstack-location`                         | `.dominevo-location`              | storage root marker                       |
 * | `.camstack-backup-manifest.json`             | `.dominevo-backup-manifest.json`  | system backup directories                 |
 * | `~/.camstack`, `camstack-data`, `CamStack`   | `~/.dominevo`, ...                | CLI home, default data dir, desktop data  |
 * | table `@camstack/<addon>:<collection>`       | `@dominevo/...`                   | per-addon settings tables (the DB)        |
 * | `_collection_declarations.name`, ledger rows | `@dominevo/...`                   | declarations and migration ledger         |
 * | any TEXT cell with `@camstack/`              | `@dominevo/`                      | bindings, addon ids in records and blobs  |
 * | `secret://%40camstack%2F<addon>/...`         | `secret://%40dominevo%2F...`      | markers in blobs, `keychain:*` rows       |
 * | keychain value AAD = the ref                 | re-encrypted under the new ref    | `keychain:secrets.ciphertext`             |
 * | keychain DEK AAD `camstack-keychain-dek:<k>` | `dominevo-keychain-dek:<k>`       | `keychain:keys.wrappedDek`                |
 * | KEK fingerprint label `camstack-keychain-v1` | `dominevo-keychain-v1`            | `keychain:keys.kekFingerprint`            |
 * | MQTT `enc:v1` salt `camstack-mqtt-broker:v1` | `dominevo-mqtt-broker:v1`         | legacy broker passwords in settings rows  |
 * | device leaf SAN `camstack:credential:<id>`   | `dominevo:credential:<id>`        | issued client certificates (NOT fixable)  |
 *
 * Not persisted, so not migrated: event topics (`camstack.evt.*`), Moleculer
 * service names, HTTP headers, JWT `typ` strings, mDNS types. They are on the
 * wire between running nodes; the checklist covers the ones an operator acts on.
 */

/** The tool's name on the MCP. */
export const TOOL_NAME = 'migrate_from_camstack'

/** `camstack` -> `dominevo` in every casing the codemod handles; the same rule as `renamedPath`. */
export function renamedName(name: string): string {
  return name.replace(/camstack/gi, (m) => {
    if (m === m.toUpperCase()) return 'DOMINEVO'
    return m.charAt(0) === m.charAt(0).toUpperCase() ? 'Dominevo' : 'dominevo'
  })
}

/** True when a path segment still carries the old name. */
export function hasOldName(name: string): boolean {
  return /camstack/i.test(name)
}

export interface TokenRewrite {
  readonly from: string
  readonly to: string
  readonly label: string
}

/** Text rewritten inside every TEXT cell of the settings database. */
export const TOKEN_REWRITES: readonly TokenRewrite[] = [
  { from: '@camstack/', to: '@dominevo/', label: 'addon id / package name' },
  { from: '%40camstack%2F', to: '%40dominevo%2F', label: 'keychain ref owner (url-encoded)' },
]

/** Strings counted and REPORTED in the database, never rewritten: they name a place on disk. */
export const REPORT_ONLY_TOKENS: readonly string[] = [
  'camstack-data',
  'camstack-agent-data',
  '/opt/camstack-hub',
  '/tmp/camstack-cache',
]

/** The scope directory under `addons/` and the key in package.json. */
export const OLD_SCOPE_DIR = '@camstack'
export const OLD_SCOPE_PREFIX = '@camstack/'
export const NEW_SCOPE_PREFIX = '@dominevo/'
export const OLD_MANIFEST_KEY = 'camstack'
export const NEW_MANIFEST_KEY = 'dominevo'

/** The url-encoded owner token wherever it sits in a ref (the generic cell rewrite changes the markers by the same token). */
export const OLD_REF_TOKEN = '%40camstack%2F'
export const NEW_REF_TOKEN = '%40dominevo%2F'

export const OLD_DEK_AAD_PREFIX = 'camstack-keychain-dek:'
export const NEW_DEK_AAD_PREFIX = 'dominevo-keychain-dek:'
export const OLD_FINGERPRINT_LABEL = 'camstack-keychain-v1'
export const NEW_FINGERPRINT_LABEL = 'dominevo-keychain-v1'

export const OLD_MQTT_SALT = 'camstack-mqtt-broker:v1'
export const NEW_MQTT_SALT = 'dominevo-mqtt-broker:v1'

/** The device-certificate SAN prefixes of the old build, for the re-enrol report. */
export const OLD_SAN_PREFIXES: readonly string[] = ['camstack:credential:', 'camstack:user:']
