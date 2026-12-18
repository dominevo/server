/**
 * What the Remote editor works on: the layout link (`remote` store) and the
 * command map (`media-player-commands` store) as ONE draft, so the modal, the
 * IR library and the sources panel edit a single value. `bindings` is the map's
 * `roles`. `splitEditorConfig` turns the draft back into the two stored shapes.
 */
import {
  EMPTY_MEDIA_COMMANDS,
  EMPTY_REMOTE_CONFIG,
  MediaCommandMapSchema,
  type MediaCommandMap,
  type RemoteConfig,
  RemoteConfigSchema,
  remoteSourceSteps,
} from '@dominevo/types'

export interface RemoteEditorConfig extends RemoteConfig, Omit<MediaCommandMap, 'roles'> {
  readonly bindings: MediaCommandMap['roles']
}

export const EMPTY_REMOTE_EDITOR_CONFIG: RemoteEditorConfig = {
  ...EMPTY_REMOTE_CONFIG,
  ...EMPTY_MEDIA_COMMANDS,
  bindings: EMPTY_MEDIA_COMMANDS.roles,
}

export function editorConfigOf(
  layout: RemoteConfig,
  commands: MediaCommandMap,
): RemoteEditorConfig {
  const { roles, ...rest } = commands
  return { ...rest, ...layout, bindings: roles }
}

export interface SplitEditorConfig {
  readonly layout: RemoteConfig
  readonly commands: MediaCommandMap
}

export function splitEditorConfig(editor: RemoteEditorConfig): SplitEditorConfig {
  const { layoutTemplateId, bindings, ...rest } = editor
  return { layout: { layoutTemplateId }, commands: { ...rest, roles: bindings } }
}

/** Two drafts are the same configuration whatever order their keys were built in. */
export function sameEditorConfig(
  a: RemoteEditorConfig,
  b: RemoteEditorConfig | undefined,
): boolean {
  if (b === undefined) return false
  const canon = (config: RemoteEditorConfig): string => {
    const { layout, commands } = splitEditorConfig(config)
    return JSON.stringify([
      layout.layoutTemplateId,
      commands.roles,
      commands.power,
      commands.defaultTransmitterId,
      commands.irLibraryFile,
      commands.customButtons,
      commands.sources,
      commands.stepDelayMs,
      commands.refusedSources,
    ])
  }
  return canon(a) === canon(b)
}

export interface EditorIssue {
  readonly path: readonly PropertyKey[]
  readonly code: string
  readonly message: string
}

export type EditorConfigParse =
  | { readonly success: true; readonly data: RemoteEditorConfig }
  | { readonly success: false; readonly error: { readonly issues: readonly EditorIssue[] } }

/**
 * The editor knows only the OVERRIDES, so it asks that a source step be one of
 * them; the server accepts a step the native driver covers too (`setCommands`
 * asks the resolver), which the Commands modal will offer.
 */
function unboundStepIssues(editor: RemoteEditorConfig): readonly EditorIssue[] {
  return editor.sources.flatMap((source, index) =>
    remoteSourceSteps(source)
      .filter((role) => editor.bindings[role] === undefined)
      .map(
        (role): EditorIssue => ({
          path: ['sources', index, 'steps'],
          code: 'custom',
          message: `"${source.name}" presses ${role}, which is not bound`,
        }),
      ),
  )
}

/** The schemas of both stored shapes, applied to the one draft. */
export const EditorConfigSchema = {
  safeParse(editor: RemoteEditorConfig): EditorConfigParse {
    const { layout, commands } = splitEditorConfig(editor)
    const commandsParsed = MediaCommandMapSchema.safeParse(commands)
    const layoutParsed = RemoteConfigSchema.safeParse(layout)
    const issues: readonly EditorIssue[] = [
      ...(commandsParsed.success ? [] : commandsParsed.error.issues),
      ...(layoutParsed.success ? [] : layoutParsed.error.issues),
      ...unboundStepIssues(editor),
    ]
    if (issues.length > 0 || !commandsParsed.success || !layoutParsed.success) {
      return { success: false, error: { issues } }
    }
    return { success: true, data: editorConfigOf(layoutParsed.data, commandsParsed.data) }
  },
}
