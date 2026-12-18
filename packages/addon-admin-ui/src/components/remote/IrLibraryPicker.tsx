/**
 * "Search the IR library" for one key: the dialog's body is taken over (like the
 * layout editor) by the files of a source, then the commands of the chosen file.
 * The way back returns to the remote with the key still selected; nothing is
 * written here (the caller's draft takes what is picked).
 */
import { type RemoteEditorConfig } from './remote-editor-config'
import type { IrLibraryFileRef, SmartIrDraft } from '@dominevo/types'
import { Button, DialogBody, DialogHeader, DialogTitle } from '@dominevo/ui-library'
import { ArrowLeft } from 'lucide-react'
import { type ReactNode, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { IrLibraryCommands } from './IrLibraryCommands'
import { IrLibraryFiles, type LibraryFile } from './IrLibraryFiles'
import { coverageRoleNames, type LibraryMatch } from './ir-library-model'
import type { BindableRole } from './remote-config-model'

export interface IrLibraryPickerProps {
  readonly role: BindableRole
  readonly roleLabel: string
  readonly roles: readonly BindableRole[]
  readonly roleLabelOf: (role: string) => string
  readonly config: RemoteEditorConfig
  /** Where a library code is sent: the remote's default transmitter. */
  readonly transmitterId: number
  /** The one command the operator used for the key, and the file to remember, if asked. */
  readonly onUse: (match: LibraryMatch, remember: IrLibraryFileRef | null) => void
  /** "Bind all": what the file gives the remote's free keys and new buttons. */
  readonly onBindAll: (draft: SmartIrDraft, remember: IrLibraryFileRef | null) => void
  readonly onBack: () => void
}

export function IrLibraryPicker({
  role,
  roleLabel,
  roles,
  roleLabelOf,
  config,
  transmitterId,
  onUse,
  onBindAll,
  onBack,
}: IrLibraryPickerProps): ReactNode {
  const { t } = useTranslation()
  const [target, setTarget] = useState<LibraryFile | null>(null)
  const layoutRoles = roles.filter((r) => r.inLayout)
  const roleNames = coverageRoleNames(layoutRoles.length > 0 ? layoutRoles : roles)
  return (
    <>
      <DialogHeader className="flex-row items-center gap-2">
        <Button
          size="sm"
          variant="ghost"
          onClick={target === null ? onBack : () => setTarget(null)}
          aria-label={t('remote.library.back')}
          data-testid="library-back"
        >
          <ArrowLeft className="h-3.5 w-3.5" aria-hidden />
        </Button>
        <div className="min-w-0">
          <DialogTitle className="truncate">
            {target === null
              ? t('remote.library.title', { name: roleLabel })
              : t('remote.library.fileTitle', { file: target.file.name, name: roleLabel })}
          </DialogTitle>
          <p className="truncate text-xs text-foreground-muted">
            {target === null
              ? t('remote.library.subtitle')
              : t('remote.library.fileSubtitle', {
                  source: target.source.label,
                  count: target.file.commandCount ?? 0,
                })}
          </p>
        </div>
      </DialogHeader>
      <DialogBody className="space-y-3">
        {target === null ? (
          <IrLibraryFiles
            roleNames={roleNames}
            remembered={config.irLibraryFile}
            onOpen={setTarget}
          />
        ) : (
          <IrLibraryCommands
            target={target}
            role={role}
            roleLabel={roleLabel}
            roles={roles}
            roleLabelOf={roleLabelOf}
            config={config}
            transmitterId={transmitterId}
            onUse={onUse}
            onBindAll={onBindAll}
          />
        )}
      </DialogBody>
    </>
  )
}
