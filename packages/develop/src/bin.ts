#!/usr/bin/env node
/** `dominevo-develop <command>`: the build steps an addon repo runs from its own package.json. */
import { runBuildRnPlugin } from './rn-plugin/cli.js'

const [command, ...rest] = process.argv.slice(2)
if (command === 'build-rn-plugin') {
  process.exit(await runBuildRnPlugin(rest))
}
process.stderr.write('usage: dominevo-develop build-rn-plugin <entry> <outDir>\n')
process.exit(2)
