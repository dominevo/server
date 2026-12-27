/**
 * How to add the optional renderer. Node looks for it from where THIS package
 * lies, not from the author's folder, so the answer depends on how the tool runs.
 */
import * as path from 'node:path'

const RENDERER_SPEC = 'sharp@^0.35.2'
/** Their trees are laid out by the manager itself: an npm command would damage them. */
const OTHER_MANAGERS: ReadonlySet<string> = new Set(['.pnpm', 'pnpm', '.yarn', '.bun', '.volta'])
/** The directory of a global install: `<prefix>/lib/node_modules`, on Windows `…/npm/node_modules`. */
const GLOBAL_PARENTS: ReadonlySet<string> = new Set(['lib', 'npm'])

/** `moduleFile` is the running `<develop>/<dist or src>/icons/<file>`, links resolved. */
export function rendererInstallHint(moduleFile: string): string {
  const parts = moduleFile.split(path.sep)
  if (parts.includes('_npx')) {
    return `npx -y -p dominevo -p ${RENDERER_SPEC} dominevo <the same arguments>`
  }
  const outermost = parts.indexOf('node_modules')
  if (outermost === -1) {
    const checkout = path.resolve(path.dirname(moduleFile), '../../../..')
    return `run npm install in ${checkout}`
  }
  if (parts.some((part) => OTHER_MANAGERS.has(part))) {
    return `add ${RENDERER_SPEC} next to the dominevo package, with the package manager that installed it`
  }
  const parent = parts.slice(0, outermost).join(path.sep)
  if (!GLOBAL_PARENTS.has(path.basename(parent))) {
    return `npm install --prefix "${parent}" ${RENDERER_SPEC}`
  }
  const prefix = path.basename(parent) === 'lib' ? path.dirname(parent) : parent
  return `npm install -g --prefix "${prefix}" ${RENDERER_SPEC}`
}
