/**
 * NetShell — the multi-host Net tools app (host API 9 kit). A phone has one fixed bottom bar, Machines |
 * Terminal | Files | Tools, and the machine in use is named above the page. A wide window keeps the
 * machines in a column on the left and switches Terminal | Files | Tools on top. What was open, and where,
 * is kept on the device (`useKitStorage`), so the app reopens on the last page. The shells of every open
 * machine stay mounted in `TerminalLayer`, beside the pages and not inside them, so a shell survives a
 * change of section, of machine and of layout.
 */
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { StyleSheet, View, useWindowDimensions } from 'react-native'
import {
  AppSections,
  EmptyState,
  KIT_WIDE_BREAKPOINT,
  logger,
  SegmentedTabs,
  useKitBottomInset,
  ScreenToolbar,
  useConfirm,
  useKitStorage,
  useKitFrameActive,
  useKitKeepFrame,
  useNotice,
  type KitAppSection,
  KitScreenScroll,
} from '@dominevo/viewer-kit'
import { ElsewhereShells } from './ElsewhereShells.js'
import { FilePanes } from './FilePanes.js'
import { FilesTab } from './FilesTab.js'
import { HostForm } from './HostForm.js'
import { HostPicker, type HostPickerData } from './HostPicker.js'
import { HostStrip } from './HostStrip.js'
import { HostWorkspace } from './HostWorkspace.js'
import { IdentityEditor } from './IdentityEditor.js'
import { MACHINE_SIDE_WIDTH, MachineSide } from './MachineSide.js'
import { NetClipboardProvider } from './NetClipboard.js'
import { useHostUploadsControl } from './NetUploads.js'
import { ActionButton, BlockSkeleton, NetRefreshContext, ReadWarning } from './NetUi.js'
import { TerminalLayer } from './TerminalLayer.js'
import type { ShellReport } from './TerminalTab.js'
import { ToolsPane } from './ToolsPane.js'
import { Chip } from './NetUi.js'
import {
  useBrowsable,
  useHosts,
  useIdentities,
  useKnownHosts,
  useMyShells,
  useNetMe,
  useNodeDirectory,
} from './net-api.js'
import { resolveBarInset } from './bottom-inset.js'
import { machineRows, netLayout, paneCount } from './net-layout.js'
import { elsewhereShells, shellsPollOn, type ElsewhereShell } from './net-elsewhere.js'
import { limitsFrom } from './net-limits.js'
import { besideAfterSelect, besideOf, nextBeside } from './net-split.js'
import { draftOf, errorText, pinOf, type HostDraft } from './net-model.js'
import {
  addShell,
  adoptShell,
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
import { ProblemProvider } from './NetProblem.js'
import { useNetT } from './use-net-t.js'

type BarSection = Extract<HostSection, 'terminal' | 'files' | 'tools'>
/** The phone's bottom bar: the machines first, then the three sections of the open one. Always the same four. */
type PhoneSection = 'hosts' | BarSection
const BAR_SECTIONS: readonly BarSection[] = ['terminal', 'files', 'tools']
const PHONE_SECTIONS: readonly PhoneSection[] = ['hosts', ...BAR_SECTIONS]
const SECTION_ICONS: Readonly<Record<PhoneSection, string>> = {
  hosts: 'server',
  terminal: 'terminal',
  files: 'archive',
  tools: 'hammer',
}

const alwaysActive = (): boolean => true
/** The kit export exists or not for the whole life of the bundle, so the hook order never changes. A host without it is always "on screen". */
const useFrameActive: () => boolean =
  typeof useKitFrameActive === 'function' ? useKitFrameActive : alwaysActive

/** How often the list of shells open elsewhere is read while the terminal is on screen. */
const ELSEWHERE_POLL_MS = 30_000
/** Until the hub's `session` frame says how long it holds a shell, an adopted one is assumed held this long. */
const ADOPT_GRACE_MS = 60 * 60_000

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
  const uploads = useHostUploadsControl()
  useKitKeepFrame()
  // The frame stays mounted when the person goes to another app: nothing is asked of the hub while it is not on screen.
  const onScreen = useFrameActive()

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
  /** Remounts the phone's section switch on the section the app chose (it keeps its own state otherwise). */
  const [nav, setNav] = useState(0)
  /** Where the phone's bottom bar stands; `hosts` until a machine is open. */
  const [phone, setPhone] = useState<PhoneSection>('hosts')
  const [barInset, setBarInset] = useState(0)
  /** Per machine, the shell kept beside the active one (wide windows); not kept between launches. */
  const [besideBy, setBesideBy] = useState<Readonly<Record<string, string>>>({})
  const [slotTop, setSlotTop] = useState(0)
  const { width } = useWindowDimensions()
  const layout = netLayout(width, KIT_WIDE_BREAKPOINT)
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
        if (page !== null) {
          setSectionState(barSectionOf(page.section))
          setPhone(barSectionOf(page.section))
        }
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
    setPhone(section)
    setNav((n) => n + 1)
    setSession((s) => {
      const next = openHost(s, host, nextId)
      return setSection(next, host.id, section)
    })
  }
  const select = (hostId: string): void => {
    setSettings(null)
    setSession((s) => setSection(selectHost(s, hostId), hostId, section))
  }
  const goMachines = (): void => {
    setPhone('hosts')
    setNav((n) => n + 1)
  }
  const closeTab = async (hostId: string): Promise<void> => {
    const tab = session.tabs.find((x) => x.hostId === hostId)
    if (tab === undefined) return
    const sending = uploads?.unfinished(hostId) ?? 0
    const shellsOpen = attachedShells(tab) > 0
    if (shellsOpen || sending > 0) {
      // Everything closing the machine would cut short is said before it happens.
      const lines = [
        ...(shellsOpen ? [t('net.hostTabs.closeMessage')] : []),
        ...(sending > 0 ? [t('net.hostTabs.closeUploads', { count: sending })] : []),
      ]
      const ok = await confirm({
        title: t('net.hostTabs.closeTitle', { host: hostOf(hostId)?.label ?? hostId }),
        message: lines.join(' '),
        confirmLabel: t('net.hostTabs.close'),
        destructive: true,
      })
      if (!ok) return
    }
    uploads?.forgetHost(hostId)
    for (const shell of tab.shells) endRequests.current.add(shell.id)
    setSettings((s) => (s !== null && s.hostId === hostId ? null : s))
    if (session.tabs.length === 1) goMachines()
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
  const terminalOn =
    session.active !== null &&
    section === 'terminal' &&
    settings === null &&
    (layout === 'wide' || phone === 'terminal')
  const watchShells = shellsPollOn(terminalOn, onScreen)
  const myShells = useMyShells(loaded && watchShells)
  const reloadShells = myShells.reload
  useEffect(() => {
    if (!watchShells) return
    const id = setInterval(reloadShells, ELSEWHERE_POLL_MS)
    return () => clearInterval(id)
  }, [watchShells, reloadShells])
  const elsewhere = elsewhereShells(myShells.data ?? [], session, hostList)
  /** Attaches this device to a shell shown elsewhere; the hub takes it from the other device. */
  const bringHere = (shell: ElsewhereShell): void => {
    const target = hostOf(shell.hostId)
    if (target === undefined) return
    setSettings(null)
    setSectionState('terminal')
    setPhone('terminal')
    setNav((n) => n + 1)
    setSession((s) =>
      adoptShell(
        s,
        target,
        { sessionId: shell.sessionId, graceMs: ADOPT_GRACE_MS },
        nextId,
        Date.now(),
      ),
    )
  }
  const beside =
    activeTab === undefined ? null : besideOf(activeTab, besideBy[activeTab.hostId] ?? null)
  const keepBeside = (hostId: string, shellId: string | null): void =>
    setBesideBy((kept) => {
      const { [hostId]: _dropped, ...rest } = kept
      return shellId === null ? rest : { ...rest, [hostId]: shellId }
    })
  const toggleBeside = (): void => {
    if (activeTab === undefined) return
    if (beside !== null) return keepBeside(activeTab.hostId, null)
    const other = nextBeside(activeTab)
    if (other !== null) return keepBeside(activeTab.hostId, other)
    // One shell only: a second one opens and takes the screen, the first stays beside it.
    const first = activeTab.activeShell
    const result = addShell(session, activeTab.hostId, nextId, limits)
    if (result.kind === 'refused' || first === null) return addShellTo(activeTab.hostId)
    setSession(result.session)
    keepBeside(activeTab.hostId, first)
  }
  const pickShell = (shellId: string): void => {
    if (activeTab === undefined) return
    keepBeside(activeTab.hostId, besideAfterSelect(activeTab, beside, shellId))
    setSession((s) => selectShell(s, activeTab.hostId, shellId))
  }
  const report = (hostId: string, shellId: string, r: ShellReport): void => {
    if (r.kind === 'bind') reloadShells()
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
  /** A section the app chose itself (the wide window's switch): the phone's bar follows at its next mount. */
  const goSection = (id: string): void => {
    onSection(id)
    setPhone(barSectionOf(isHostSection(id) ? id : undefined))
    setNav((n) => n + 1)
  }
  /** The phone's bottom bar moved: the machines page is a place of its own, the rest are the machine's sections. */
  const onPhoneSection = (id: string): void => {
    if (id === 'hosts') return setPhone('hosts')
    setPhone(barSectionOf(isHostSection(id) ? id : undefined))
    onSection(id)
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

  const host = hostOf(activeTab?.hostId ?? null)
  const openSettings = (hostId: string): void =>
    setSettings({ hostId, view: { kind: 'workspace' } })
  const chromeProps: ChromeProps = {
    session,
    hosts: hostList,
    host,
    onSelect: select,
    onClose: (id) => void closeTab(id),
    onAdd: goMachines,
    onSettings: () => {
      if (activeTab !== undefined) openSettings(activeTab.hostId)
    },
  }
  const frame = (children: React.ReactNode, grow = true): React.JSX.Element => (
    <HostFrame grow={grow} {...chromeProps}>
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
          // The machine is gone, and its files with it: said, since nothing asked first.
          const cut = uploads?.forgetHost(current.hostId) ?? 0
          if (cut > 0)
            notice({
              title: t('net.upload.cutTitle'),
              message: t('net.upload.cut', { count: cut }),
            })
          setSession((s) => closeHost(s, current.hostId))
          close()
        }}
        onOpenConnection={close}
        {...(current.view.overlay === undefined ? {} : { initialOverlay: current.view.overlay })}
      />
    )
  }
  const fixes = (overlay: 'fingerprint' | 'signIn'): void => {
    if (activeTab !== undefined)
      setSettings({ hostId: activeTab.hostId, view: { kind: 'workspace', overlay } })
  }
  const toolsPane = (target: NetHostRow): React.JSX.Element => (
    <ToolsPane
      host={target}
      hosts={hostList}
      known={knownList}
      onCheckFingerprint={() => fixes('fingerprint')}
      onFixSignIn={() => fixes('signIn')}
      onAddShare={() => openSettings(target.id)}
      onChanged={reloadAll}
    />
  )

  /** One section of the phone layout: the open machines and the toolbar above its content. */
  const sectionBody = (id: PhoneSection): React.JSX.Element => {
    if (id === 'hosts')
      return <HostPicker data={pickerData} mode="page" onPick={open} onClose={() => undefined} />
    if (settings !== null) return settingsPage(settings) ?? <View style={styles.fill} />
    if (activeTab === undefined)
      return (
        <EmptyState
          icon="server"
          title={t('net.phone.noMachine.title')}
          body={t('net.phone.noMachine.body')}
          action={{ label: t('net.phone.noMachine.action'), onPress: goMachines }}
        />
      )
    if (host === undefined) return frame(<BlockSkeleton />)
    if (id === 'terminal') return <View style={styles.fill} />
    if (id === 'tools') return frame(toolsPane(host))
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
            <HostChrome {...chromeProps} />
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
              onPress={() => openSettings(host.id)}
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
            onAddShare={() => openSettings(host.id)}
            retryToken={token}
            onScreen={setFilesScreen}
          />
        )}
      </View>
    )
  }

  const sections: readonly KitAppSection[] = PHONE_SECTIONS.map((id) => ({
    id,
    label: t(`net.hostbar.${id}`),
    icon: SECTION_ICONS[id],
    render: () => sectionBody(id),
  }))

  /** The right side of a wide window: the machine's name, the section switch on top, the section under it. */
  const wideBody = (): React.JSX.Element => {
    if (settings !== null) return settingsPage(settings) ?? <View style={styles.fill} />
    if (activeTab === undefined)
      return (
        <EmptyState
          icon="server"
          title={t('net.machines.pickTitle')}
          body={t('net.machines.pickHint')}
        />
      )
    if (host === undefined)
      return (
        <View style={styles.content}>
          <BlockSkeleton />
        </View>
      )
    return (
      <View style={styles.fill}>
        {/* Room under the toolbar: its round gear is taller than the title, and must not reach the switch below. */}
        <View style={styles.wideHead}>
          <ScreenToolbar
            title={host.label}
            subtitle={host.address}
            actions={[
              {
                id: 'host-settings',
                icon: 'settings',
                label: t('net.hostSettings'),
                onPress: () => openSettings(host.id),
              },
            ]}
          />
        </View>
        <SegmentedTabs
          options={BAR_SECTIONS.map((id) => ({
            id,
            label: t(`net.hostbar.${id}`),
            icon: SECTION_ICONS[id],
          }))}
          value={section}
          onChange={goSection}
          testID="net-section-switch"
        />
        <View style={styles.fill} onLayout={(e) => setSlotTop(Math.round(e.nativeEvent.layout.y))}>
          {section === 'files' ? (
            <FilePanes
              host={host}
              shareId={activeTab.shareId ?? host.shares[0]?.id ?? null}
              hosts={hostList}
              known={knownList}
              browsable={browsable}
              dual={paneCount(width) === 2}
              onSelectShare={(shareId) => setSession((s) => selectShare(s, host.id, shareId))}
              onFixSignIn={(hostId) =>
                setSettings({ hostId, view: { kind: 'workspace', overlay: 'signIn' } })
              }
              onAddShare={openSettings}
              onChanged={reloadAll}
            />
          ) : section === 'tools' ? (
            toolsPane(host)
          ) : null}
        </View>
      </View>
    )
  }

  const wide = layout === 'wide'
  const terminalShown =
    activeTab !== undefined &&
    section === 'terminal' &&
    settings === null &&
    (wide || phone === 'terminal')
  return (
    <NetRefreshContext.Provider value={reloadAll}>
      <NetClipboardProvider>
        <ProblemProvider>
          <View style={styles.fill}>
            {wide ? (
              <View style={styles.wide}>
                <MachineSide
                  rows={machineRows(
                    hostList,
                    session.tabs.map((tab) => tab.hostId),
                    session.active,
                  )}
                  answered={hosts.data !== undefined}
                  onOpen={(hostId) => {
                    const target = hostOf(hostId)
                    if (target !== undefined) open(target)
                  }}
                  onClose={(hostId) => void closeTab(hostId)}
                  onAdd={() => setPicker(true)}
                />
                <View style={styles.fill}>{wideBody()}</View>
              </View>
            ) : (
              <AppSections
                key={nav}
                sections={sections}
                initial={phone}
                stateKey={`net-tools-${nav}`}
                onChange={onPhoneSection}
                persistent={<InsetProbe onInset={setBarInset} />}
              />
            )}
            <TerminalLayer
              shown={terminalShown}
              rect={
                wide
                  ? { top: slotTop, left: MACHINE_SIDE_WIDTH, bottom: 0 }
                  : { top: 0, left: 0, bottom: barInset }
              }
              session={session}
              hosts={hostList}
              known={knownList}
              chrome={(children) => (wide ? <View>{children}</View> : frame(children, false))}
              limits={limits}
              beside={wide && paneCount(width) === 2 ? beside : null}
              {...(wide && paneCount(width) === 2 ? { onBeside: toggleBeside } : {})}
              footer={<ElsewhereShells shells={elsewhere} onBring={bringHere} />}
              endRequests={endRequests}
              onAddShell={() => {
                if (activeTab !== undefined) addShellTo(activeTab.hostId)
              }}
              onSelectShell={pickShell}
              onCloseShell={(shellId) => {
                if (activeTab !== undefined) void closeShell(activeTab.hostId, shellId)
              }}
              onReport={report}
              onLimits={setHubLimits}
              onFix={fixes}
              onSettings={() => {
                if (activeTab !== undefined) openSettings(activeTab.hostId)
              }}
              total={totalShellCount(session)}
            />
          </View>
          {picker ? (
            <HostPicker
              data={pickerData}
              mode="sheet"
              onPick={open}
              onClose={() => setPicker(false)}
            />
          ) : null}
        </ProblemProvider>
      </NetClipboardProvider>
    </NetRefreshContext.Provider>
  )
}

/** Reads the room the phone's bottom bar takes, from inside the section switch, for the layer outside it. */
function InsetProbe({ onInset }: { readonly onInset: (inset: number) => void }): null {
  const inset = resolveBarInset(useKitBottomInset)
  useEffect(() => {
    onInset(inset)
  }, [inset, onInset])
  return null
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

/** The strip of open hosts and the toolbar (host name, its settings gear): the top of every phone section. */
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

const styles = StyleSheet.create({
  fill: { flex: 1 },
  wideHead: { paddingBottom: SPACING.sm },
  wide: { flex: 1, flexDirection: 'row' },
  content: { padding: SCREEN_GUTTER, gap: SPACING.xl },
  pad: { padding: SCREEN_GUTTER, gap: SPACING.md },
  chips: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: SPACING.md,
    paddingHorizontal: SCREEN_GUTTER,
    paddingTop: SPACING.md,
  },
})
