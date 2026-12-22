import { useState, type ReactNode } from 'react'
import { Server, Settings } from 'lucide-react'
import {
  Breadcrumb,
  Button,
  Card,
  CodeBlock,
  CollapsibleCard,
  ConfirmActionButton,
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  EmptyState,
  ErrorBox,
  Input,
  KebabMenu,
  MissingDeviceMarker,
  PageShell,
  SectionCard,
  SettingRow,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
  Toast,
  FormSaveBar,
} from '@dominevo/ui-library'
import { FX } from './fixtures'
import { listEntry, matrixEntry, type GalleryEntry } from './gallery-model'

type DialogWidth = 'sm' | 'md' | 'lg' | 'form'
const DIALOG_WIDTHS: readonly DialogWidth[] = ['sm', 'md', 'lg', 'form']

function noop(): void {
  // a gallery sample never acts
}

function FixtureTabs({ appearance }: { readonly appearance: 'underline' | 'pills' }): ReactNode {
  return (
    <Tabs defaultValue="one" appearance={appearance}>
      <TabsList>
        <TabsTrigger value="one">{FX.tabOne}</TabsTrigger>
        <TabsTrigger value="two">{FX.tabTwo}</TabsTrigger>
        <TabsTrigger value="three">{FX.tabThree}</TabsTrigger>
      </TabsList>
      <TabsContent value="one">
        <p className="p-2 text-body text-foreground-muted">{FX.hint}</p>
      </TabsContent>
    </Tabs>
  )
}

function FixtureCollapsible({ expanded }: { readonly expanded: boolean }): ReactNode {
  const [open, setOpen] = useState(expanded)
  return (
    <CollapsibleCard
      expanded={open}
      onExpandedChange={setOpen}
      header={<span className="text-body">{FX.section}</span>}
    >
      <p className="p-3 text-body text-foreground-muted">{FX.hint}</p>
    </CollapsibleCard>
  )
}

function FixtureDialog({ width }: { readonly width: DialogWidth }): ReactNode {
  return (
    <Dialog open>
      <DialogContent inline width={width}>
        <DialogHeader>
          <DialogTitle>{FX.title}</DialogTitle>
          <DialogDescription>{FX.hint}</DialogDescription>
        </DialogHeader>
        <DialogBody>
          <Input defaultValue={FX.name} aria-label={FX.label} />
        </DialogBody>
        <DialogFooter>
          <Button variant="ghost">{FX.cancel}</Button>
          <Button>{FX.save}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

export const SURFACE_ENTRIES: readonly GalleryEntry[] = [
  matrixEntry('Card', { Variant: ['flat', 'bordered'] }, (c) => (
    <Card variant={c['Variant'] === 'bordered' ? 'bordered' : 'flat'} className="p-3 text-body">
      {FX.name}
    </Card>
  )),
  listEntry('CollapsibleCard', [
    ['Expanded=false', () => <FixtureCollapsible expanded={false} />],
    ['Expanded=true', () => <FixtureCollapsible expanded />],
  ]),
  listEntry('SectionCard', [
    [
      'Header=title',
      () => (
        <SectionCard headingId="gallery-section-a" title={FX.section}>
          <p className="p-3 text-body text-foreground-muted">{FX.hint}</p>
        </SectionCard>
      ),
    ],
    [
      'Header=icon-and-actions',
      () => (
        <SectionCard
          headingId="gallery-section-b"
          title={FX.section}
          icon={Settings}
          actions={<Button size="xs">{FX.add}</Button>}
        >
          <p className="p-3 text-body text-foreground-muted">{FX.hint}</p>
        </SectionCard>
      ),
    ],
  ]),
  listEntry('SettingRow', [
    ['Value=text', () => <SettingRow label={FX.rowLabel}>{FX.rowValue}</SettingRow>],
    [
      'Value=with-actions',
      () => (
        <SettingRow label={FX.rowLabel} actions={<Button size="xs">{FX.save}</Button>}>
          {FX.rowValue}
        </SettingRow>
      ),
    ],
  ]),
  matrixEntry(
    'Tabs',
    { Appearance: ['underline', 'pills'] },
    (c) => <FixtureTabs appearance={c['Appearance'] === 'pills' ? 'pills' : 'underline'} />,
    {
      covers: ['TabsContent', 'TabsList', 'TabsTrigger'],
      limit:
        'AdminTabs (admin-ui local) keeps the active tab in the URL; Tabs is the strip it draws.',
    },
  ),
  matrixEntry(
    'Dialog',
    { Width: DIALOG_WIDTHS },
    (c) => <FixtureDialog width={DIALOG_WIDTHS.find((w) => w === c['Width']) ?? 'md'} />,
    {
      covers: [
        'DialogBody',
        'DialogContent',
        'DialogDescription',
        'DialogFooter',
        'DialogHeader',
        'DialogTitle',
        'DialogTrigger',
      ],
      limit:
        'Drawn open and in the page flow (inline); the modal backdrop and focus trap are not captured.',
    },
  ),
  listEntry(
    'ConfirmActionButton',
    [
      [
        'Variant=outline',
        () => (
          <ConfirmActionButton
            label={FX.delete}
            description={FX.confirmBody}
            action={async () => undefined}
          />
        ),
      ],
      [
        'Variant=danger',
        () => (
          <ConfirmActionButton
            label={FX.delete}
            description={FX.confirmBody}
            triggerVariant="danger"
            action={async () => undefined}
          />
        ),
      ],
      [
        'State=disabled',
        () => (
          <ConfirmActionButton
            label={FX.delete}
            description={FX.confirmBody}
            disabled
            action={async () => undefined}
          />
        ),
      ],
    ],
    {
      covers: ['ConfirmActionDialog'],
      limit: 'Only the trigger is drawn; the confirm dialog opens on press and runs a real action.',
    },
  ),
  matrixEntry('EmptyState', { Content: ['title', 'title-description', 'with-action'] }, (c) => (
    <EmptyState
      icon={Server}
      title={FX.emptyTitle}
      description={c['Content'] === 'title' ? undefined : FX.emptyBody}
      action={c['Content'] === 'with-action' ? <Button size="sm">{FX.add}</Button> : undefined}
    />
  )),
  matrixEntry(
    'ErrorBox',
    { Variant: ['danger', 'warning'], Content: ['message', 'title-retry'] },
    (c) => (
      <ErrorBox
        variant={c['Variant'] === 'warning' ? 'warning' : 'danger'}
        title={c['Content'] === 'title-retry' ? FX.errorTitle : undefined}
        message={FX.errorBody}
        onRetry={c['Content'] === 'title-retry' ? noop : undefined}
      />
    ),
  ),
  matrixEntry(
    'MissingDeviceMarker',
    { Device: ['one', 'another'] },
    (c) => (
      <MissingDeviceMarker
        deviceId={c['Device'] === 'one' ? 12 : 345}
        onReplace={noop}
        onRemove={noop}
      />
    ),
    {
      covers: ['MissingDeviceMarker'],
      limit:
        'The replacement dialog (ReplaceDeviceDialog) opens on Replace and reads the live device list.',
    },
  ),
  matrixEntry('Toast', { Severity: ['info', 'warning', 'critical'] }, (c) => (
    <Toast
      title={FX.toastTitle}
      message={FX.toastBody}
      severity={
        c['Severity'] === 'critical' ? 'critical' : c['Severity'] === 'warning' ? 'warning' : 'info'
      }
      onDismiss={noop}
    />
  )),
  listEntry('FormSaveBar', [
    ['State=pending', () => <FormSaveBar pendingCount={2} onSave={noop} onDiscard={noop} />],
    ['State=saving', () => <FormSaveBar pendingCount={2} saving onSave={noop} onDiscard={noop} />],
    [
      'State=problem',
      () => <FormSaveBar pendingCount={1} problem={FX.problem} onSave={noop} onDiscard={noop} />,
    ],
  ]),
  listEntry(
    'PageShell',
    [
      [
        'Header=title-subtitle',
        () => (
          <PageShell icon={Server} title={FX.pageTitle} subtitle={FX.pageSubtitle}>
            <p className="text-body text-foreground-muted">{FX.hint}</p>
          </PageShell>
        ),
      ],
      [
        'Header=with-actions',
        () => (
          <PageShell
            icon={Server}
            title={FX.pageTitle}
            subtitle={FX.pageSubtitle}
            actions={<Button size="sm">{FX.add}</Button>}
          >
            <p className="text-body text-foreground-muted">{FX.hint}</p>
          </PageShell>
        ),
      ],
    ],
    { limit: 'AdminPage (admin-ui local) is a thin wrapper over PageShell.' },
  ),
  listEntry('Breadcrumb', [
    [
      'Depth=3',
      () => (
        <Breadcrumb
          items={[
            { label: FX.crumbHome, onClick: noop },
            { label: FX.crumbPage, onClick: noop },
            { label: FX.crumbLeaf },
          ]}
        />
      ),
    ],
  ]),
  listEntry(
    'KebabMenu',
    [
      [
        'State=closed',
        () => <KebabMenu items={[{ id: 'rename', label: FX.kebab, onClick: noop }]} />,
      ],
    ],
    {
      limit: 'The open menu is a popover anchored to its trigger; only the trigger is captured.',
    },
  ),
  listEntry('CodeBlock', [['State=default', () => <CodeBlock>{FX.code}</CodeBlock>]]),
]
