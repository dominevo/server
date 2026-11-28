/**
 * `migrate_from_camstack`: the one-shot, manual, AI-driven migration of a
 * node's persisted state from the old product name (planning#757, step 3).
 * Self-contained and temporary: deleted a week after the last node migrates.
 * See `names.ts` for the old -> new table.
 */
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { text } from '../tool-result.js'
import type { ToolTextResult } from '../context.js'
import { CHECKLIST } from './checklist.js'
import { TOOL_NAME } from './names.js'
import { realProcessProbe } from './probe.js'
import { apply, inventory, MigrateArgsShape, type MigrateArgs, type MigrateDeps } from './run.js'

const DESCRIPTION =
  'ONE-SHOT migration of a node from the old product name. Stage "inventory": read-only list of every old-named file, directory and database cell with the action apply would take (the database is opened only when you pass nodeStopped: true and no process holds its files). Stage "apply": needs nodeStopped: true, a verified backupPath outside the data dir, confirm: true, and the keychain master key (masterKeyFiles) because every secret is re-encrypted; renames files, rewrites the SQLite keys in one transaction, writes a JSON report, and a second run answers nothing-to-do. Stage "checklist": the manual items. Never print or pass secrets: key files are read from disk.'

export function defaultDeps(): MigrateDeps {
  return { probe: realProcessProbe, now: () => new Date() }
}

export async function migrateFromCamstack(
  args: MigrateArgs,
  deps: MigrateDeps = defaultDeps(),
): Promise<unknown> {
  switch (args.stage) {
    case 'inventory':
      return inventory(args, deps)
    case 'apply':
      return apply(args, deps)
    case 'checklist':
      return { status: 'ok', stage: 'checklist', items: CHECKLIST }
  }
}

export function registerMigrateFromCamstack(server: McpServer): void {
  server.tool(
    TOOL_NAME,
    DESCRIPTION,
    MigrateArgsShape,
    async (args): Promise<ToolTextResult> => text(await migrateFromCamstack(args)),
  )
}
