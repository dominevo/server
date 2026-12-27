/**
 * How to add the optional renderer. Node looks for it from where THIS package
 * lies, not from the author's folder, so the answer depends on how the tool runs.
 */
import * as fs from 'node:fs'
import * as path from 'node:path'

const RENDERER_SPEC = 'sharp@^0.35.2'
/** Their trees are laid out by the manager itself: an npm command would damage them. */
const OTHER_MANAGERS: ReadonlySet<string> = new Set(['.pnpm', 'pnpm', '.yarn', '.bun', '.volta'])
/**
 * `moduleFile` is the running `<develop>/<dist or src>/icons/<file>`, links resolved.
 *
 * A plain `npm install` removes whatever the folder's package.json does not list, so
 * it is only named where there is one. In a global tree it would delete the author's
 * other tools. When it is not certain which tree this is, there is no command.
 */
export function rendererInstallHint(
  moduleFile: string,
  platform: NodeJS.Platform = process.platform,
): string {
  const { sep, basename, dirname, join, resolve } = platform === 'win32' ? path.win32 : path.posix
  const parts = moduleFile.split(sep)
  if (parts.includes('_npx')) {
    const run = `npx -y -p dominevo -p ${RENDERER_SPEC} dominevo`
    return `${run} <the same arguments>; as an MCP server: claude mcp add dominevo -- ${run} mcp --toolsets develop`
  }
  const outermost = parts.indexOf('node_modules')
  if (outermost === -1) {
    return `run npm install in ${resolve(dirname(moduleFile), '../../../..')}`
  }
  const parent = parts.slice(0, outermost).join(sep)
  const byHand = `add ${RENDERER_SPEC} to ${join(parent, 'node_modules')}, with the package manager that installed dominevo there`
  if (parts.some((part) => OTHER_MANAGERS.has(part))) return byHand
  if (fs.existsSync(join(parent, 'package.json'))) {
    return `npm install --prefix "${parent}" ${RENDERER_SPEC}`
  }
  // npm's global tree: `<prefix>/node_modules` on Windows, `<prefix>/lib/node_modules` elsewhere.
  if (platform === 'win32') return `npm install -g --prefix "${parent}" ${RENDERER_SPEC}`
  if (basename(parent) !== 'lib') return byHand
  return `npm install -g --prefix "${dirname(parent)}" ${RENDERER_SPEC}`
}
