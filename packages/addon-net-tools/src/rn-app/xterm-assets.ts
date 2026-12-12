/**
 * xterm-assets — the terminal emulator as text, inlined at build time by `scripts/build-rn-plugin.ts`
 * (`text-asset:`). The only importer is the terminal screen: specs build the document from stand-ins.
 */
import fitJs from 'text-asset:@xterm/addon-fit/lib/addon-fit.js'
import xtermCss from 'text-asset:@xterm/xterm/css/xterm.css'
import xtermJs from 'text-asset:@xterm/xterm/lib/xterm.js'
import { buildTerminalDocument } from './terminal-document.js'

export const TERMINAL_DOCUMENT: string = buildTerminalDocument({
  xtermJs,
  xtermCss,
  fitJs,
})
