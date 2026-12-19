/**
 * How each role resolves on the media player being edited (`describe` of the
 * `media-player-commands` cap), offered to the layout editor so its role picker
 * can mark the roles this player cannot send. Empty outside a device (the
 * Templates page): the picker then shows no resolution.
 */
import type { MediaRoleResolutionKind } from '@dominevo/types'
import { createContext, useContext } from 'react'

const NO_RESOLUTIONS: ReadonlyMap<string, MediaRoleResolutionKind> = new Map()

export const RemoteRoleResolutionContext =
  createContext<ReadonlyMap<string, MediaRoleResolutionKind>>(NO_RESOLUTIONS)

export function useRoleResolutions(): ReadonlyMap<string, MediaRoleResolutionKind> {
  return useContext(RemoteRoleResolutionContext)
}
