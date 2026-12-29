import { Camera, Plus, Trash2 } from 'lucide-react'
import {
  Badge,
  Button,
  Checkbox,
  ConfigFormBuilder,
  CopyButton,
  FormField,
  IconButton,
  Input,
  Label,
  PasswordInput,
  Progress,
  Radio,
  Select,
  Separator,
  Skeleton,
  Slider,
  StatusBadge,
  Switch,
  Textarea,
  InfoHint,
  Tooltip,
  TooltipContent,
  TooltipTrigger,
  ValueBar,
  type BadgeSize,
  type BadgeStyle,
  type BadgeVariant,
  type StatusBadgeStatus,
} from '@dominevo/ui-library'
import { FX } from './fixtures'
import { listEntry, matrixEntry, type GalleryEntry } from './gallery-model'

type ButtonVariant = 'primary' | 'secondary' | 'ghost' | 'danger' | 'outline'
type ButtonSize = 'xs' | 'sm' | 'md' | 'lg'

const BUTTON_VARIANTS: readonly ButtonVariant[] = [
  'primary',
  'secondary',
  'ghost',
  'danger',
  'outline',
]
const BUTTON_SIZES: readonly ButtonSize[] = ['xs', 'sm', 'md', 'lg']
const BADGE_VARIANTS: readonly BadgeVariant[] = [
  'default',
  'success',
  'warning',
  'danger',
  'info',
  'primary',
  'neutral',
]
const STATUSES: readonly StatusBadgeStatus[] = [
  'online',
  'offline',
  'degraded',
  'unknown',
  'running',
  'stopped',
  'error',
  'idle',
  'enabled',
  'disabled',
]

function noop(): void {
  // a gallery sample never acts
}

/** Narrow a matrix value back to its union; a value outside it is a gallery bug. */
function pick<T extends string>(all: readonly T[], value: string | undefined): T {
  const found = all.find((candidate) => candidate === value)
  if (found === undefined) throw new Error(`design gallery: "${value}" is not one of ${all.join()}`)
  return found
}

export const CONTROL_ENTRIES: readonly GalleryEntry[] = [
  matrixEntry(
    'Button',
    {
      Variant: BUTTON_VARIANTS,
      Size: BUTTON_SIZES,
      State: ['default', 'disabled'],
    },
    (c) => (
      <Button
        variant={pick(BUTTON_VARIANTS, c['Variant'])}
        size={pick(BUTTON_SIZES, c['Size'])}
        disabled={c['State'] === 'disabled'}
      >
        {FX.save}
      </Button>
    ),
  ),
  matrixEntry(
    'IconButton',
    {
      Variant: BUTTON_VARIANTS,
      Size: ['sm', 'md', 'lg'],
      State: ['default', 'disabled'],
    },
    (c) => (
      <IconButton
        icon={c['Variant'] === 'danger' ? Trash2 : Plus}
        aria-label={FX.add}
        variant={pick(BUTTON_VARIANTS, c['Variant'])}
        size={pick(['sm', 'md', 'lg'] as const, c['Size'])}
        disabled={c['State'] === 'disabled'}
      />
    ),
  ),
  matrixEntry(
    'Badge',
    {
      Variant: BADGE_VARIANTS,
      Style: ['solid', 'fill', 'outline'],
      Size: ['sm', 'md'],
    },
    (c) => (
      <Badge
        variant={pick(BADGE_VARIANTS, c['Variant'])}
        // ui-check-ok: Badge's `style` prop is its solid/fill/outline look, not an inline style
        style={pick<BadgeStyle>(['solid', 'fill', 'outline'], c['Style'])}
        size={pick<BadgeSize>(['sm', 'md'], c['Size'])}
        icon={<Camera className="h-3 w-3" />}
      >
        {FX.name}
      </Badge>
    ),
  ),
  matrixEntry('StatusBadge', { Status: STATUSES, Size: ['sm', 'md'] }, (c) => (
    <StatusBadge
      status={pick(STATUSES, c['Status'])}
      size={pick(['sm', 'md'] as const, c['Size'])}
    />
  )),
  matrixEntry(
    'Input',
    { State: ['default', 'error', 'disabled'], Content: ['empty', 'filled'] },
    (c) => (
      <Input
        state={c['State'] === 'error' ? 'error' : 'default'}
        disabled={c['State'] === 'disabled'}
        placeholder={FX.placeholder}
        defaultValue={c['Content'] === 'filled' ? FX.name : ''}
        aria-label={FX.label}
      />
    ),
  ),
  matrixEntry('Textarea', { State: ['default', 'error', 'disabled'] }, (c) => (
    <Textarea
      state={c['State'] === 'error' ? 'error' : 'default'}
      disabled={c['State'] === 'disabled'}
      defaultValue={FX.body}
      aria-label={FX.label}
    />
  )),
  matrixEntry(
    'Select',
    {
      State: ['default', 'disabled'],
      Content: ['placeholder', 'selected'],
      Options: ['label', 'label and line'],
    },
    (c) => (
      <Select
        options={[...(c['Options'] === 'label' ? FX.options : FX.optionsWithLines)]}
        value={c['Content'] === 'selected' ? 'a' : ''}
        placeholder={FX.placeholder}
        disabled={c['State'] === 'disabled'}
        onChange={noop}
        aria-label={FX.label}
      />
    ),
  ),
  matrixEntry('Switch', { Checked: ['off', 'on'], State: ['default', 'disabled'] }, (c) => (
    <Switch
      checked={c['Checked'] === 'on'}
      disabled={c['State'] === 'disabled'}
      onCheckedChange={noop} // save-discard: a gallery sample never writes
      label={FX.label}
    />
  )),
  matrixEntry('Checkbox', { Checked: ['off', 'on'], State: ['default', 'disabled'] }, (c) => (
    <Checkbox
      checked={c['Checked'] === 'on'}
      disabled={c['State'] === 'disabled'}
      onChange={noop}
      aria-label={FX.label}
    />
  )),
  matrixEntry('Radio', { Checked: ['off', 'on'], State: ['default', 'disabled'] }, (c) => (
    <Radio
      name="gallery-radio"
      checked={c['Checked'] === 'on'}
      disabled={c['State'] === 'disabled'}
      onChange={noop}
      aria-label={FX.label}
    />
  )),
  listEntry('Slider', [
    ['State=default', () => <Slider min={0} max={100} defaultValue={40} aria-label={FX.label} />],
    [
      'State=disabled',
      () => <Slider min={0} max={100} defaultValue={40} disabled aria-label={FX.label} />,
    ],
    [
      'State=muted',
      () => <Slider min={0} max={100} defaultValue={40} muted aria-label={FX.label} />,
    ],
  ]),
  listEntry('ValueBar', [
    [
      'State=default',
      () => (
        <ValueBar
          ariaLabel={FX.label}
          value={40}
          min={0}
          max={100}
          step={1}
          valueText={(value) => `${value}%`}
          onCommit={async () => true}
        />
      ),
    ],
    [
      'State=vertical',
      () => (
        <ValueBar
          ariaLabel={FX.label}
          value={40}
          min={0}
          max={100}
          step={1}
          valueText={(value) => `${value}%`}
          onCommit={async () => true}
          orientation="vertical"
        />
      ),
    ],
  ]),
  listEntry('Label', [['State=default', () => <Label>{FX.label}</Label>]]),
  listEntry('Separator', [
    ['Orientation=horizontal', () => <Separator className="w-40" />],
    ['Orientation=vertical', () => <Separator orientation="vertical" className="h-10" />],
  ]),
  matrixEntry(
    'FormField',
    {
      Orientation: ['vertical', 'horizontal'],
      State: ['default', 'required', 'error'],
    },
    (c) => (
      <FormField
        label={FX.label}
        description={FX.hint}
        required={c['State'] === 'required'}
        error={c['State'] === 'error' ? FX.problem : undefined}
        orientation={c['Orientation'] === 'horizontal' ? 'horizontal' : 'vertical'}
      >
        <Input
          state={c['State'] === 'error' ? 'error' : 'default'}
          defaultValue={FX.name}
          aria-label={FX.label}
        />
      </FormField>
    ),
  ),
  listEntry('FormFieldError', [
    [
      'State=refused',
      () => (
        <ConfigFormBuilder
          schema={{
            sections: [
              {
                id: 'gallery',
                title: FX.label,
                fields: [{ type: 'text', key: 'name', label: FX.label }],
              },
            ],
          }}
          values={{ name: FX.name }}
          onChange={() => {}}
          fieldErrors={{ name: FX.problem }}
        />
      ),
    ],
  ]),
  listEntry(
    'PasswordInput',
    [
      ['State=empty', () => secretField('', false, {})],
      ['State=hidden', () => secretField(FX.secret, false, {})],
      ['State=shown', () => secretField(FX.secret, true, {})],
      ['State=revealing', () => secretField(FX.secret, false, { busy: true })],
      ['State=reveal-failed', () => secretField(FX.secret, false, { error: FX.problem })],
    ],
    {
      covers: ['SecretFieldControl'],
      limit:
        'SecretFieldControl reveals through the audited keychain call, which needs a hub; PasswordInput is the control it draws.',
    },
  ),
  matrixEntry(
    'Progress',
    {
      Tone: ['primary', 'success', 'warning', 'danger'],
      Value: ['0', '45', '100', 'unknown'],
    },
    (c) => (
      <Progress
        tone={pick(['primary', 'success', 'warning', 'danger'] as const, c['Tone'])}
        value={c['Value'] === 'unknown' ? null : Number(c['Value'])}
        label={FX.label}
        showValue
        className="w-56"
      />
    ),
  ),
  listEntry('Skeleton', [
    ['Shape=line', () => <Skeleton className="h-4 w-48" />],
    ['Shape=block', () => <Skeleton className="h-16 w-48" />],
  ]),
  listEntry(
    'Tooltip',
    [
      [
        'State=open',
        () => (
          <div className="pt-8">
            <Tooltip open>
              <TooltipTrigger>
                <Button variant="outline" size="sm">
                  {FX.label}
                </Button>
              </TooltipTrigger>
              <TooltipContent>{FX.tip}</TooltipContent>
            </Tooltip>
          </div>
        ),
      ],
    ],
    { covers: ['TooltipContent', 'TooltipTrigger'] },
  ),
  listEntry('InfoHint', [['State=default', () => <InfoHint>{FX.tip}</InfoHint>]]),
  listEntry('CopyButton', [
    ['State=icon', () => <CopyButton value={FX.code} srLabel={FX.label} />],
    ['State=labelled', () => <CopyButton value={FX.code} label={FX.save} />],
    ['State=disabled', () => <CopyButton value={FX.code} srLabel={FX.label} disabled />],
  ]),
]

function secretField(
  value: string,
  shown: boolean,
  extra: { readonly busy?: boolean; readonly error?: string },
) {
  return (
    <PasswordInput
      value={value}
      onValueChange={noop}
      shown={shown}
      onToggleShown={noop}
      busy={extra.busy}
      error={extra.error ?? null}
      aria-label={FX.label}
    />
  )
}
