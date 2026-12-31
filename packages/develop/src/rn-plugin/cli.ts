import { buildRnPlugin } from './build.js'

export const BUILD_RN_PLUGIN_USAGE = 'usage: build-rn-plugin <entry> <outDir> [--zod-english-only]'

const ZOD_ENGLISH_ONLY = '--zod-english-only'

/**
 * `build-rn-plugin <entry> <outDir> [--zod-english-only]`: builds the plugin and prints one line per bundle. Returns the
 * process exit code; the caller (the `dominevo-develop` bin, `dominevo develop`) owns `process.exit`.
 */
export async function runBuildRnPlugin(
  args: readonly string[],
  out: { readonly write: (text: string) => unknown } = process.stdout,
  err: { readonly write: (text: string) => unknown } = process.stderr,
): Promise<number> {
  const [entry, outDir, ...flags] = args
  const unknown = flags.some((flag) => flag !== ZOD_ENGLISH_ONLY)
  if (entry === undefined || outDir === undefined || unknown) {
    err.write(`${BUILD_RN_PLUGIN_USAGE}\n`)
    return 2
  }
  try {
    const outputs = await buildRnPlugin({ entry, outDir, zodEnglishOnly: flags.length > 0 })
    for (const o of outputs) out.write(`${o.file} ${o.bytes} bytes\n`)
    return 0
  } catch (error) {
    err.write(`${error instanceof Error ? error.message : String(error)}\n`)
    return 1
  }
}
