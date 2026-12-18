/**
 * The stored Remote editor config of a device: the layout link (`remote`) and
 * the command map (`media-player-commands`) read as one value, and written as
 * two (`saveRemoteEditorConfig`).
 */
import {
  useMediaPlayerCommandsGetCommands,
  useMediaPlayerCommandsSetCommands,
  useRemoteGetConfig,
  useRemoteSetConfig,
} from '@dominevo/ui-library'
import { editorConfigOf, type RemoteEditorConfig, splitEditorConfig } from './remote-editor-config'

export interface StoredEditorConfig {
  readonly data: RemoteEditorConfig | undefined
  readonly status: 'pending' | 'error' | 'success'
  readonly error: { readonly message: string } | null
  readonly refetch: () => void
}

export function useStoredEditorConfig(deviceId: number, enabled = true): StoredEditorConfig {
  const layout = useRemoteGetConfig({ deviceId }, { enabled })
  const commands = useMediaPlayerCommandsGetCommands({ deviceId }, { enabled })
  const data =
    layout.data === undefined || commands.data === undefined
      ? undefined
      : editorConfigOf(layout.data, commands.data)
  const failed = layout.status === 'error' ? layout : commands.status === 'error' ? commands : null
  return {
    data,
    status: failed !== null ? 'error' : data === undefined ? 'pending' : 'success',
    error: failed?.error ?? null,
    refetch: () => {
      void layout.refetch()
      void commands.refetch()
    },
  }
}

/** Writes both halves; the first refusal is the answer (the commands first: the layout link needs no resolution). */
export function useSaveEditorConfig(): (
  deviceId: number,
  config: RemoteEditorConfig,
) => Promise<{ readonly refusal: string | null }> {
  const setLayout = useRemoteSetConfig()
  const setCommands = useMediaPlayerCommandsSetCommands()
  return async (deviceId, config) => {
    const { layout, commands } = splitEditorConfig(config)
    const saved = await setCommands.mutateAsync({ deviceId, commands })
    if (saved.status === 'refused') return { refusal: saved.detail }
    const linked = await setLayout.mutateAsync({ deviceId, config: layout })
    if (linked.status === 'refused') return { refusal: linked.detail }
    return { refusal: null }
  }
}
