/**
 * NetShell — the multi-host Net tools app (host API 9 kit). Open hosts are tabs across the top ("folders");
 * each host has its own bottom bar, Terminal | Files | Tools, and a gear for its settings. With no host open the
 * host picker is the page. What was open, and where, is kept on the device (`useKitStorage`), so the app
 * reopens on the last page. The shells of every open host stay mounted in the kit's `persistent` layer, so a
 * shell survives a change of section or of host.
 */
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { StyleSheet, View } from 'react-native'
import {
  AppSections,
  logger,
  ScreenToolbar,
  useConfirm,
  useKitStorage,
  useKitKeepFrame,
  useKitTheme,
  useNotice,
  type KitAppSection,
  KitScreenScroll,
} from '@dominevo/viewer-kit'
import { FilesTab } from './FilesTab.js'
import { HostForm } from './HostForm.js'
import { HostPicker, type HostPickerData } from './HostPicker.js'
import { HostStrip } from './HostStrip.js'
import { HostWorkspace } from './HostWorkspace.js'
import { IdentityEditor } from './IdentityEditor.js'
import { NetClipboardProvider } from './NetClipboard.js'
import { ActionButton, BlockSkeleton, NetRefreshContext, ReadWarning } from './NetUi.js'
import { ShellBar } from './ShellBar.js'
import { TerminalTab, type ShellReport } from './TerminalTab.js'
import { ToolsPane } from './ToolsPane.js'
import { Chip } from './NetUi.js'
import {
  useBrowsable,
  useHosts,
  useIdentities,
  useKnownHosts,
  useNetMe,
  useNodeDirectory,
} from './net-api.js'
import { limitsFrom } from './net-limits.js'
import { draftOf, errorText, pinOf, type HostDraft } from './net-model.js'
import {
  addShell,
  attachedShells,
  bindSession,
  closeHost,
  emptySession,
  lastPage,
  loadSession,
  markEnd,
  openHost,
  pruneHosts,
  removeShell,
  saveSession,
  selectHost,
  selectShare,
  selectShell,
  setSection,
  touchShell,
  clearEnd,
  totalShellCount,
  type HostSection,
  type NetSession,
  isHostSection,
} from './net-session.js'
import { terminalRetryToken } from './net-setup.js'
import type { NetHostRow } from './net-schemas.js'
import { SCREEN_GUTTER, SPACING } from './net-tokens.js'
import type { SessionLimits } from './terminal-wire.js'
import { useNetT } from './use-net-t.js'

type BarSection = Extract<HostSection, 'terminal' | 'files' | 'tools'>
const BAR_SECTIONS: readonly BarSection[] = ['terminal', 'files', 'tools']
const SECTION_ICONS: Readonly<Record<BarSection, string>> = {
  terminal: 'terminal',
  files: 'archive',
  tools: 'hammer',
}

type SettingsView =
  | { readonly kind: 'workspace'; readonly overlay?: 'fingerprint' | 'signIn' }
  | { readonly kind: 'form' }
  | { readonly kind: 'identity' }

interface SettingsFor {
  readonly hostId: string
  readonly view: SettingsView
}

function barSectionOf(section: HostSection | undefined): BarSection {
  return section === 'files' || section === 'tools' ? section : 'terminal'
}

export function NetShell(): React.JSX.Element {
  const t = useNetT()
  const kv = useKitStorage('net-tools')
  const confirm = useConfirm()
  const notice = useNotice()
  useKitKeepFrame()

  const me = useNetMe()
  const hosts = useHosts(true)
  const known = useKnownHosts(true)
  const identities = useIdentities(true)
  const directory = useNodeDirectory(true)
  const browsable = useBrowsable()
  const reloads = [
    me.reload,
    hosts.reload,
    known.reload,
    identities.reload,
    directory.reload,
    browsable.reload,
  ]
  const reloadAll = useMemo(
    () => (): void => {
      for (const reload of reloads) reload()
    },
    // The reload callbacks are stable per hook; their identities change only with the hook's key.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    reloads,
  )

  const [session, setSession] = useState<NetSession>(emptySession)
  const [loaded, setLoaded] = useState(false)
  const [hubLimits, setHubLimits] = useState<SessionLimits | null>(null)
  const [picker, setPicker] = useState(false)
  const [settings, setSettings] = useState<SettingsFor | null>(null)
  const [section, setSectionState] = useState<BarSection>('terminal')
  const [draft, setDraft] = useState<HostDraft | null>(null)
  const [filesScreen, setFilesScreen] = useState(false)
  const counter = useRef(0)
  const endRequests = useRef<Set<string>>(new Set())
  const nextId = useCallback(
    (): string => `sh${Date.now().toString(36)}${(counter.current++).toString(36)}`,
    [],
  )

  // Read what the device kept, once the store knows the hub and the person.
  useEffect(() => {
    if (!kv.ready || loaded) return
    let live = true
    loadSession(kv).then(
      (saved) => {
        if (!live) return
        setSession(saved)
        const page = lastPage(saved)
        if (page !== null) setSectionState(barSectionOf(page.section))
        setLoaded(true)
      },
      (error: unknown) => {
        logger.warn('net-tools.session', 'the saved session could not be read', {
          error: errorText(error),
        })
        if (live) setLoaded(true)
      },
    )
    return () => {
      live = false
    }
  }, [kv, loaded])
  useEffect(() => {
    if (!loaded) return
    saveSession(kv, session).catch((error: unknown) =>
      logger.warn('net-tools.session', 'the session could not be saved', {
        error: errorText(error),
      }),
    )
  }, [kv, loaded, session])
  // A host the hub no longer lists leaves the strip; only an ANSWERED list may remove anything.
  const hostIds = hosts.data?.map((h) => h.id)
  useEffect(() => {
    if (!loaded || hostIds === undefined) return
    setSession((s) => pruneHosts(s, hostIds))
  }, [loaded, hostIds?.join('|')])

  const hostList = hosts.data ?? []
  const knownList = known.data ?? []
  const hostOf = (id: string | null): NetHostRow | undefined => hostList.find((h) => h.id === id)
  const activeTab = session.tabs.find((tab) => tab.hostId === session.active)
  const limits = limitsFrom(hubLimits)

  const open = (host: NetHostRow): void => {
    setPicker(false)
    setSettings(null)
    setSession((s) => {
      const next = openHost(s, host, nextId)
      return setSection(next, host.id, section)
    })
  }
  const select = (hostId: string): void => {
    setSettings(null)
    setSession((s) => setSection(selectHost(s, hostId), hostId, section))
  }
  const closeTab = async (hostId: string): Promise<void> => {
    const tab = session.tabs.find((x) => x.hostId === hostId)
    if (tab === undefined) return
    if (attachedShells(tab) > 0) {
      const ok = await confirm({
        title: t('net.hostTabs.closeTitle', { host: hostOf(hostId)?.label ?? hostId }),
        message: t('net.hostTabs.closeMessage'),
        confirmLabel: t('net.hostTabs.close'),
        destructive: true,
      })
      if (!ok) return
    }
    for (const shell of tab.shells) endRequests.current.add(shell.id)
    setSettings((s) => (s !== null && s.hostId === hostId ? null : s))
    setSession((s) => closeHost(s, hostId))
  }
  const addShellTo = (hostId: string): void => {
    const result = addShell(session, hostId, nextId, limits)
    if (result.kind === 'refused') {
      notice({
        title: t('net.shell.add'),
        message: t(result.scope === 'host' ? 'net.shell.fullHost' : 'net.shell.fullUser', {
          max: result.max,
        }),
      })
      return
    }
    setSession(result.session)
  }
  const closeShell = async (hostId: string, shellId: string): Promise<void> => {
    const shell = session.tabs
      .find((x) => x.hostId === hostId)
      ?.shells.find((x) => x.id === shellId)
    if (shell === undefined) return
    if (shell.sessionId !== null) {
      const ok = await confirm({
        title: t('net.shell.closeTitle'),
        message: t('net.shell.closeMessage'),
        confirmLabel: t('net.shell.close'),
        destructive: true,
      })
      if (!ok) return
    }
    endRequests.current.add(shellId)
    setSession((s) => removeShell(s, hostId, shellId))
  }
  const report = (hostId: string, shellId: string, r: ShellReport): void => {
    setSession((s) => {
      switch (r.kind) {
        case 'bind':
          return bindSession(s, hostId, shellId, {
            sessionId: r.sessionId,
            graceMs: r.graceMs,
            now: Date.now(),
          })
        case 'seen':
          return touchShell(s, hostId, shellId, r.at)
        case 'end':
          return markEnd(s, hostId, shellId, r.end)
        case 'cleared':
          return clearEnd(s, hostId, shellId)
      }
    })
  }
  const onSection = (id: string): void => {
    const next = barSectionOf(isHostSection(id) ? id : undefined)
    setSectionState(next)
    if (session.active !== null)
      setSession((s) => (s.active === null ? s : setSection(s, s.active, next)))
  }

  const pickerData: HostPickerData = { hosts, known, identities, directory, browsable, reloadAll }

  if (me.error !== null)
    return (
      <KitScreenScroll contentContainerStyle={styles.content}>
        <ReadWarning title={t('net.loadFailed')} message={me.error} onRetry={me.reload} />
      </KitScreenScroll>
    )
  if (me.data === undefined || !loaded)
    return (
      <KitScreenScroll contentContainerStyle={styles.content}>
        <BlockSkeleton />
      </KitScreenScroll>
    )
  if (activeTab === undefined)
    return (
      <NetRefreshContext.Provider value={reloadAll}>
        <HostPicker data={pickerData} mode="page" onPick={open} onClose={() => undefined} />
      </NetRefreshContext.Provider>
    )

  const host = hostOf(activeTab.hostId)
  const frame = (children: React.ReactNode, grow = true): React.JSX.Element => (
    <HostFrame
      grow={grow}
      session={session}
      hosts={hostList}
      host={host}
      onSelect={select}
      onClose={(id) => void closeTab(id)}
      onAdd={() => setPicker(true)}
      onSettings={() => setSettings({ hostId: activeTab.hostId, view: { kind: 'workspace' } })}
    >
      {children}
    </HostFrame>
  )

  const settingsPage = (current: SettingsFor): React.JSX.Element | null => {
    const target = hostOf(current.hostId)
    if (target === undefined) return null
    const close = (): void => {
      setSettings(null)
      setDraft(null)
    }
    if (current.view.kind === 'identity')
      return (
        <IdentityEditor
          identity={null}
          onClose={() => setSettings({ hostId: current.hostId, view: { kind: 'form' } })}
          onSaved={(saved) => {
            setDraft((d) => (d === null ? d : { ...d, identityId: saved.id }))
            identities.reload()
            setSettings({ hostId: current.hostId, view: { kind: 'form' } })
          }}
        />
      )
    if (current.view.kind === 'form')
      return (
        <HostForm
          host={target}
          initial={draftOf(target)}
          draft={draft ?? draftOf(target)}
          onDraft={setDraft}
          identities={identities.data ?? []}
          directory={directory.data}
          pinned={pinOf(target, knownList) !== null}
          onNewIdentity={() => setSettings({ hostId: current.hostId, view: { kind: 'identity' } })}
          onClose={() => setSettings({ hostId: current.hostId, view: { kind: 'workspace' } })}
          onSaved={() => {
            reloadAll()
            setDraft(null)
            setSettings({ hostId: current.hostId, view: { kind: 'workspace' } })
          }}
        />
      )
    return (
      <HostWorkspace
        key={`${current.hostId}/${current.view.overlay ?? ''}`}
        host={target}
        hosts={hostList}
        known={knownList}
        identities={identities.data ?? []}
        directory={directory.data}
        browsable={browsable}
        onClose={close}
        onEdit={() => {
          setDraft(draftOf(target))
          setSettings({ hostId: current.hostId, view: { kind: 'form' } })
        }}
        onChanged={reloadAll}
        onRemoved={() => {
          reloadAll()
          setSession((s) => closeHost(s, current.hostId))
          close()
        }}
        onOpenConnection={close}
        {...(current.view.overlay === undefined ? {} : { initialOverlay: current.view.overlay })}
      />
    )
  }
  const fixes = (overlay: 'fingerprint' | 'signIn'): void =>
    setSettings({ hostId: activeTab.hostId, view: { kind: 'workspace', overlay } })

  const sectionBody = (id: BarSection): React.JSX.Element => {
    if (settings !== null) return settingsPage(settings) ?? <View style={styles.fill} />
    if (host === undefined) return frame(<BlockSkeleton />)
    if (id === 'terminal') return <View style={styles.fill} />
    if (id === 'tools')
      return frame(
        <ToolsPane
          host={host}
          hosts={hostList}
          known={knownList}
          onCheckFingerprint={() => fixes('fingerprint')}
          onFixSignIn={() => fixes('signIn')}
          onAddShare={() => setSettings({ hostId: host.id, view: { kind: 'workspace' } })}
          onChanged={reloadAll}
        />,
      )
    const shares = host.shares
    const shareId = activeTab.shareId ?? shares[0]?.id ?? null
    const token = terminalRetryToken({
      fingerprint: pinOf(host, knownList)?.hostKey.sha256 ?? null,
      identityId: host.identityId,
      signInRevision: 0,
    })
    return (
      <View style={styles.fill}>
        {filesScreen ? null : (
          <>
            <HostChrome
              session={session}
              hosts={hostList}
              host={host}
              onSelect={select}
              onClose={(hid) => void closeTab(hid)}
              onAdd={() => setPicker(true)}
              onSettings={() => setSettings({ hostId: host.id, view: { kind: 'workspace' } })}
            />
            {shares.length > 1 ? (
              <View style={styles.chips} testID="net-share-bar">
                {shares.map((share) => (
                  <Chip
                    key={share.id}
                    label={share.label ?? share.name}
                    selected={share.id === shareId}
                    onPress={() => setSession((s) => selectShare(s, host.id, share.id))}
                  />
                ))}
              </View>
            ) : null}
          </>
        )}
        {shareId === null ? (
          <View style={styles.pad}>
            <ActionButton
              label={t('net.action.addShare')}
              tone="primary"
              onPress={() => setSettings({ hostId: host.id, view: { kind: 'workspace' } })}
            />
          </View>
        ) : (
          <FilesTab
            key={`${host.id}/${shareId}`}
            hostId={host.id}
            shareId={shareId}
            browsable={browsable}
            hosts={hostList}
            onHostKeyChanged={reloadAll}
            onFixSignIn={() => fixes('signIn')}
            onAddShare={() => setSettings({ hostId: host.id, view: { kind: 'workspace' } })}
            retryToken={token}
            onScreen={setFilesScreen}
          />
        )}
      </View>
    )
  }

  const sections: readonly KitAppSection[] = BAR_SECTIONS.map((id) => ({
    id,
    label: t(`net.hostbar.${id}`),
    icon: SECTION_ICONS[id],
    render: () => sectionBody(id),
  }))

  const terminalShown = section === 'terminal' && settings === null
  const persistent = (
    <TerminalLayer
      shown={terminalShown}
      session={session}
      hosts={hostList}
      known={knownList}
      chrome={(children) => frame(children, false)}
      limits={limits}
      endRequests={endRequests}
      onAddShell={() => addShellTo(activeTab.hostId)}
      onSelectShell={(shellId) => setSession((s) => selectShell(s, activeTab.hostId, shellId))}
      onCloseShell={(shellId) => void closeShell(activeTab.hostId, shellId)}
      onReport={report}
      onLimits={setHubLimits}
      onFix={fixes}
      onSettings={() => setSettings({ hostId: activeTab.hostId, view: { kind: 'workspace' } })}
      total={totalShellCount(session)}
    />
  )

  return (
    <NetRefreshContext.Provider value={reloadAll}>
      <NetClipboardProvider>
        <AppSections
          sections={sections}
          initial={section}
          stateKey="net-tools-hosts"
          onChange={onSection}
          persistent={persistent}
        />
        {picker ? (
          <HostPicker
            data={pickerData}
            mode="sheet"
            onPick={open}
            onClose={() => setPicker(false)}
          />
        ) : null}
      </NetClipboardProvider>
    </NetRefreshContext.Provider>
  )
}

interface ChromeProps {
  readonly session: NetSession
  readonly hosts: readonly NetHostRow[]
  readonly host: NetHostRow | undefined
  readonly onSelect: (hostId: string) => void
  readonly onClose: (hostId: string) => void
  readonly onAdd: () => void
  readonly onSettings: () => void
}

/** The strip of open hosts and the toolbar (host name, its settings gear): the top of every section. */
function HostChrome({
  session,
  hosts,
  host,
  onSelect,
  onClose,
  onAdd,
  onSettings,
}: ChromeProps): React.JSX.Element {
  const t = useNetT()
  return (
    <View>
      <HostStrip
        tabs={session.tabs}
        hosts={hosts}
        active={session.active ?? ''}
        onSelect={onSelect}
        onClose={onClose}
        onAdd={onAdd}
      />
      <ScreenToolbar
        title={host?.label ?? ''}
        {...(host === undefined ? {} : { subtitle: host.address })}
        actions={[
          {
            id: 'host-settings',
            icon: 'settings',
            label: t('net.hostSettings'),
            onPress: onSettings,
          },
        ]}
      />
    </View>
  )
}

/** The chrome above a section's content. */
function HostFrame({
  grow = true,
  children,
  ...chrome
}: ChromeProps & {
  /** Fill the room below (a section's content), or take only the chrome's own height (the terminal layer). */
  readonly grow?: boolean
  readonly children: React.ReactNode
}): React.JSX.Element {
  return (
    <View style={grow ? styles.fill : undefined}>
      <HostChrome {...chrome} />
      {children}
    </View>
  )
}

/** Every shell of every open host, mounted at once; only the active one of the active host is on screen. */
function TerminalLayer({
  shown,
  session,
  hosts,
  known,
  chrome,
  limits,
  total,
  endRequests,
  onAddShell,
  onSelectShell,
  onCloseShell,
  onReport,
  onLimits,
  onFix,
  onSettings,
}: {
  readonly shown: boolean
  readonly session: NetSession
  readonly hosts: readonly NetHostRow[]
  readonly known: readonly import('./net-schemas.js').NetKnownHostRow[]
  readonly chrome: (children: React.ReactNode) => React.JSX.Element
  readonly limits: ReturnType<typeof limitsFrom>
  readonly total: number
  readonly endRequests: React.MutableRefObject<Set<string>>
  readonly onAddShell: () => void
  readonly onSelectShell: (shellId: string) => void
  readonly onCloseShell: (shellId: string) => void
  readonly onReport: (hostId: string, shellId: string, report: ShellReport) => void
  readonly onLimits: (limits: SessionLimits | null) => void
  readonly onFix: (overlay: 'fingerprint' | 'signIn') => void
  readonly onSettings: () => void
}): React.JSX.Element {
  const t = useNetT()
  const { colors } = useKitTheme()
  const tab = session.tabs.find((x) => x.hostId === session.active)
  const host = hosts.find((h) => h.id === tab?.hostId)
  return (
    <View
      style={[styles.layer, { backgroundColor: colors.background }, shown ? null : styles.hidden]}
      pointerEvents={shown ? 'box-none' : 'none'}
    >
      {shown && tab !== undefined
        ? chrome(
            host !== undefined && host.terminal.ssh ? (
              <ShellBar
                tab={tab}
                limits={limits}
                total={total}
                onSelect={onSelectShell}
                onAdd={onAddShell}
                onClose={onCloseShell}
              />
            ) : (
              <View style={styles.pad}>
                <ReadWarning title={t('net.terminal.refusal.sshOff')} message="" />
                <ActionButton label={t('net.hostSettings')} onPress={onSettings} />
              </View>
            ),
          )
        : null}
      <View style={shown ? styles.shells : styles.hidden} pointerEvents="box-none">
        {session.tabs.flatMap((one) => {
          const owner = hosts.find((h) => h.id === one.hostId)
          if (owner === undefined || !owner.terminal.ssh) return []
          const retryToken = terminalRetryToken({
            fingerprint: pinOf(owner, known)?.hostKey.sha256 ?? null,
            identityId: owner.identityId,
            signInRevision: 0,
          })
          return one.shells.map((shell) => {
            const visible = shown && one.hostId === session.active && one.activeShell === shell.id
            return (
              <View key={shell.id} style={visible ? styles.fill : styles.hidden}>
                <TerminalTab
                  host={owner}
                  shell={shell}
                  retryToken={retryToken}
                  endRequests={endRequests}
                  onCheckFingerprint={() => onFix('fingerprint')}
                  onFixSignIn={() => onFix('signIn')}
                  onReport={(r) => onReport(one.hostId, shell.id, r)}
                  onLimits={onLimits}
                />
              </View>
            )
          })
        })}
      </View>
    </View>
  )
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  content: { padding: SCREEN_GUTTER, gap: SPACING.xl },
  pad: { padding: SCREEN_GUTTER, gap: SPACING.md },
  chips: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: SPACING.md,
    paddingHorizontal: SCREEN_GUTTER,
    paddingTop: SPACING.md,
  },
  layer: { ...StyleSheet.absoluteFill },
  hidden: { display: 'none' },
  shells: { flex: 1 },
})
