/**
 * HostWorkspace — one opened host, a pushed screen with its own bar: Files · Terminal · Tools. The app bar
 * (Hosts, Keys) stays hidden while it is open, Back returns to the host list, and Edit / Remove of the host
 * sit behind the toolbar. The Terminal, once opened, stays mounted under the other tabs so its shell
 * survives a look at the files.
 */
import React, { useCallback, useState } from 'react'
import { ScrollView, StyleSheet, View } from 'react-native'
import {
  ScreenToolbar,
  useAppSectionsHidden,
  useConfirm,
  useHostBack,
  useNotice,
} from '@dominevo/viewer-kit'
import { FilesTab } from './FilesTab.js'
import { HostTools } from './HostTools.js'
import { Chip } from './NetUi.js'
import { TerminalTab } from './TerminalTab.js'
import { useNetActions, type NetData } from './net-api.js'
import { errorText, hostSections, shownHostSection, type HostSectionId } from './net-model.js'
import type {
  NetBrowsableHostRow,
  NetHostRow,
  NetIdentityRow,
  NetKnownHostRow,
  NetNodeDirectory,
} from './net-schemas.js'
import { SCREEN_GUTTER, SPACING } from './net-tokens.js'
import { useNetT } from './use-net-t.js'

export interface HostWorkspaceProps {
  readonly host: NetHostRow
  readonly hosts: readonly NetHostRow[]
  readonly known: readonly NetKnownHostRow[]
  readonly identities: readonly NetIdentityRow[]
  readonly directory: NetNodeDirectory | undefined
  readonly browsable: NetData<readonly NetBrowsableHostRow[]>
  readonly onClose: () => void
  readonly onEdit: () => void
  readonly onCheckKey: () => void
  readonly onAddShare: () => void
  /** The host or its shares changed on the hub. */
  readonly onChanged: () => void
  /** The host is gone. */
  readonly onRemoved: () => void
}

export function HostWorkspace(props: HostWorkspaceProps): React.JSX.Element {
  const { host, onClose, onEdit, onChanged, onRemoved } = props
  const t = useNetT()
  const actions = useNetActions()
  const confirm = useConfirm()
  const notice = useNotice()
  const [asked, setAsked] = useState<HostSectionId>('files')
  const [terminalOpened, setTerminalOpened] = useState(false)
  const [screenOpen, setScreenOpen] = useState(false)
  const onScreen = useCallback((open: boolean): void => setScreenOpen(open), [])
  const shown = shownHostSection(host, asked)

  useAppSectionsHidden(true)
  useHostBack(() => {
    onClose()
    return true
  })

  const open = (id: HostSectionId): void => {
    if (id === 'terminal') setTerminalOpened(true)
    setAsked(id)
  }

  const removeHost = async (): Promise<void> => {
    const ok = await confirm({
      title: t('net.host.removeTitle', { host: host.label }),
      message: t('net.host.removeMessage'),
      confirmLabel: t('net.remove'),
      destructive: true,
    })
    if (!ok) return
    try {
      await actions.removeHost(host.id)
      onRemoved()
    } catch (err: unknown) {
      notice({ title: t('net.removeFailed'), message: errorText(err) })
    }
  }

  return (
    <View style={styles.fill} testID="net-host-workspace">
      {screenOpen ? null : (
        <ScreenToolbar
          title={host.label}
          subtitle={host.address}
          onBack={onClose}
          actions={[
            {
              id: 'edit',
              icon: 'pencil',
              label: t('net.edit'),
              onPress: onEdit,
              overflow: true,
            },
            {
              id: 'remove',
              icon: 'trash',
              label: t('net.host.remove'),
              onPress: () => void removeHost(),
              overflow: true,
            },
          ]}
        />
      )}
      {screenOpen ? null : (
        <View style={styles.bar} accessibilityLabel={t('net.hostbar.label')}>
          {hostSections(host).map((section) => (
            <Chip
              key={section.id}
              label={t(section.labelKey)}
              selected={shown === section.id}
              onPress={() => open(section.id)}
            />
          ))}
        </View>
      )}
      {shown === 'files' ? (
        <FilesTab
          hostId={host.id}
          browsable={props.browsable}
          hosts={props.hosts}
          onHostKeyChanged={onChanged}
          onScreen={onScreen}
        />
      ) : null}
      {terminalOpened && host.terminal.ssh ? (
        <View style={shown === 'terminal' ? styles.fill : styles.hidden}>
          <TerminalTab host={host} onCheckKey={props.onCheckKey} />
        </View>
      ) : null}
      {shown === 'tools' ? (
        <ScrollView contentContainerStyle={styles.tools}>
          <HostTools
            host={host}
            known={props.known}
            identities={props.identities}
            directory={props.directory}
            onCheckKey={props.onCheckKey}
            onAddShare={props.onAddShare}
            onChanged={onChanged}
          />
        </ScrollView>
      ) : null}
    </View>
  )
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  hidden: { display: 'none' },
  bar: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: SPACING.md,
    paddingHorizontal: SCREEN_GUTTER,
    paddingBottom: SPACING.md,
  },
  tools: { padding: SCREEN_GUTTER, gap: SPACING['2xl'] },
})
