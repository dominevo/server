#!/usr/bin/env node
/** `dominevo-develop <command>`: the build steps an addon repo runs from its own package.json. */
import { runDevelopBin } from './bin-main.js'

process.exit(await runDevelopBin(process.argv.slice(2), process.stdout, process.stderr))
