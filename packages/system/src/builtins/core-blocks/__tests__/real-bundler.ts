/** esbuild itself, behind the narrow surface `compileBlock` asks for. */
import * as esbuild from 'esbuild'
import type { BlockTranspiler } from '../compile-block.js'

export const realBundler: BlockTranspiler = {
  build: async (options) => {
    const result = await esbuild.build({
      ...options,
      entryPoints: [...options.entryPoints],
      plugins: options.plugins.map((p) => ({ name: p.name, setup: (b) => p.setup(b) })),
    })
    return { errors: result.errors, metafile: result.metafile }
  },
}
