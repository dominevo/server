/**
 * The generic store methods of the API take the name of a table. The tables of the keychain are not
 * theirs to serve, whoever calls and whatever for (D1320): its own methods decide what is shown of a
 * secret, and write down who asked.
 *
 * Decided here and not in the store, which the keychain itself keeps its rows in: it calls the store
 * inside the hub and never through the API.
 */
import { tablesNamedBy } from '@dominevo/server/system'

/** The capabilities whose methods take a table name, as they are mounted. */
const STORE_ROUTERS: ReadonlySet<string> = new Set(['settingsStore', 'dataStoreProvider'])
/** Every table of the keychain, also the copies it sets aside. */
const KEYCHAIN_TABLES = 'keychain:'

export function namesKeychainTable(path: string, input: unknown): boolean {
  const [router] = path.split('.')
  if (router === undefined || !STORE_ROUTERS.has(router)) return false
  // SQLite compares names without regard to case.
  return tablesNamedBy(input).some((table) =>
    table.trim().toLowerCase().startsWith(KEYCHAIN_TABLES),
  )
}
