import { defineConfig } from 'tsup'

export default defineConfig({
  entry: { cli: 'src/cli.ts', main: 'src/main.ts' },
  format: ['esm'],
  target: 'node18',
  outDir: 'dist',
  clean: true,
  // Keep the `node:` prefix: `node:sqlite` exists only under it, so stripping it emits a bare
  // `sqlite` import that npm cannot resolve (the published 0.1.2 failed to start that way).
  removeNodeProtocol: false,
  banner: {
    js: '#!/usr/bin/env node',
  },
  // Keep these out of the bundle so npm resolves them at install time:
  //   • @dominevo/server — optional dep, dynamic-imported only for serve/agent
  //   • @clack/prompts   — runtime dep, ESM-only with peer-style deps we
  //     don't want to inline (sisteransi, picocolors, etc.)
  //   • @dominevo/develop — ships skills/ + templates/ beside dist/; bundling
  //     would break import.meta.url resolution for those directories.
  external: ['@dominevo/server/main.js', '@clack/prompts', '@dominevo/develop'],
})
