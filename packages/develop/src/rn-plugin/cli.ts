import { buildRnPlugin } from './build.js'

export const BUILD_RN_PLUGIN_USAGE = 'usage: build-rn-plugin <entry> <outDir>'

/**
 * `build-rn-plugin <entry> <outDir>`: builds the plugin and prints one line per bundle. Returns the
 * process exit code; the caller (the `dominevo-develop` bin, `dominevo develop`) owns `process.exit`.
 */
export async function runBuildRnPlugin(
  args: readonly string[],
  out: { readonly write: (text: string) => unknown } = process.stdout,
  err: { readonly write: (text: string) => unknown } = process.stderr,
): Promise<number> {
  const [entry, outDir] = args
  if (entry === undefined || outDir === undefined) {
    err.write(`${BUILD_RN_PLUGIN_USAGE}\n`)
    return 2
  }
  try {
    const outputs = await buildRnPlugin({ entry, outDir })
    for (const o of outputs) out.write(`${o.file} ${o.bytes} bytes\n`)
    return 0
  } catch (error) {
    err.write(`${error instanceof Error ? error.message : String(error)}\n`)
    return 1
  }
}
