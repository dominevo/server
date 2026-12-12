/**
 * build-rn-plugin — the server's own addons build their viewer plugin through the same code a
 * third-party addon uses: `dominevo-develop build-rn-plugin` of `@dominevo/develop`. This file only
 * runs that source from the workspace, so there is no second copy of the build.
 *
 *   npx tsx scripts/build-rn-plugin.ts <entry> <outDir>
 */
import { runBuildRnPlugin } from '../packages/develop/src/rn-plugin/cli.js'

void runBuildRnPlugin(process.argv.slice(2)).then((code) => process.exit(code))
