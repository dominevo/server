/** The native pictures: the render tests of the viewer's push-kit draw them. */
import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync } from 'node:fs'
import path from 'node:path'

const PACKAGE = 'modules/push-kit/ios'
const TESTS = 'WidgetRenderTests'

/** Only on a Mac, and only with the viewer checked out. */
export function takeNativePictures(viewer: string, out: string): void {
  const dir = path.join(viewer, PACKAGE)
  if (!existsSync(path.join(dir, 'Package.swift'))) {
    throw new Error(
      `${dir} has no Package.swift: give the viewer with --viewer <dir>, or its pictures with --native <dir>`,
    )
  }
  mkdirSync(out, { recursive: true })
  const run = spawnSync('swift', ['test', '--filter', TESTS], {
    cwd: dir,
    env: { ...process.env, WIDGET_RENDER_OUT: out },
    stdio: ['ignore', 'inherit', 'inherit'],
  })
  if (run.error) throw new Error('swift cannot be run', { cause: run.error })
  if (run.status !== 0) throw new Error(`${TESTS} failed: no native pictures`)
}
