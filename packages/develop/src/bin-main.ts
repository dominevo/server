import { runBuildRnPlugin } from './rn-plugin/cli.js'

export const DEVELOP_BIN_USAGE = 'usage: dominevo-develop build-rn-plugin <entry> <outDir>'

/** The `dominevo-develop` command line: returns the exit code, writes through the given sinks. */
export async function runDevelopBin(
  args: readonly string[],
  out: { readonly write: (text: string) => unknown },
  err: { readonly write: (text: string) => unknown },
): Promise<number> {
  const [command, ...rest] = args
  if (command === 'build-rn-plugin') return runBuildRnPlugin(rest, out, err)
  err.write(`${DEVELOP_BIN_USAGE}\n`)
  return 2
}
