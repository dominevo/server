/**
 * `npm run ui:shots -- --viewer <dir> --hub <url> --route </cameras>` arguments.
 *
 *   --viewer <dir>   a viewer Expo web export built for the hub mount:
 *                    `EXPO_PUBLIC_WEB_BASE_PATH=/viewer npx expo export --platform web --output-dir dist --clear`
 *                    in a viewer checkout. Served at /viewer/dominevo/ on a local origin that
 *                    reverse-proxies everything else (websockets too) to the hub, so the admin
 *                    session cookie is same-origin and the viewer's own bootstrap picks it up.
 *                    Routes are viewer routes WITHOUT the mount prefix (`/cameras`).
 *   --hub <url>      the dev hub (https, explicit); credentials exactly as hub mode
 *
 * Every other flag is the hub mode's (`hub-args.ts`); any route is allowed.
 */
import * as path from 'node:path'
import { type HubShotsArgs, parseHubArgs } from './hub-args.js'

export interface ViewerShotsArgs extends HubShotsArgs {
  /** Absolute directory of the web export (holds `index.html`). */
  readonly viewerDir: string
}

export const VIEWER_USAGE =
  'usage: npm run ui:shots -- --viewer <expo-web-export-dir> --hub https://192.168.1.50:4443 --route /cameras [--route …] [--label <name>] [--audit] [--theme light|dark] [--compare <dir>]'

/** True when the argv asks for the viewer web-build mode. */
export function isViewerMode(argv: readonly string[]): boolean {
  return argv.some((a) => a === '--viewer' || a.startsWith('--viewer='))
}

export function parseViewerArgs(
  argv: readonly string[],
  root: string,
): ViewerShotsArgs | { error: string } {
  const rest: string[] = []
  let dir: string | undefined
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i] ?? ''
    if (arg === '--viewer') {
      dir = argv[++i]
    } else if (arg.startsWith('--viewer=')) {
      dir = arg.slice('--viewer='.length)
    } else {
      rest.push(arg)
    }
  }
  if (dir === undefined || dir === '') return { error: '--viewer needs a directory' }
  if (!rest.some((a) => a === '--hub' || a.startsWith('--hub='))) {
    return {
      error: '--viewer needs --hub <url>: the viewer shows data from a hub',
    }
  }
  const hubArgs = parseHubArgs([...rest, '--any-route'], root)
  if ('error' in hubArgs) return hubArgs
  return { ...hubArgs, viewerDir: path.resolve(root, dir) }
}
