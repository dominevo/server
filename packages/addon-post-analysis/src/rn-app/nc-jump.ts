import { createContext } from 'react'
import type { NcSettingsPageId } from './nc-model.js'

/**
 * Open a Settings page from anywhere inside the app (the rule editor's "Alarm settings" link). Set by the
 * root; a screen holding unsaved work wraps it so the person is asked before the jump discards that work.
 */
export const NcJumpContext = createContext<((page: NcSettingsPageId) => void) | null>(null)
