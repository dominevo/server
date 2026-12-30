/**
 * The control behind a `type: 'image'` settings field (planning#1259 S2.4).
 *
 * The image is NEVER a form value: the control reads the current one from the record's own value
 * (server-filled, read-only) and writes only through the methods of the field's capability, keyed
 * by the record id — an upload, an import from an address, a crop, a removal. Each of those lands
 * at once, like any one-shot button; the form's Save / Discard does not hold them. A record that is
 * not saved yet has no id, so the control is disabled with a "save first" hint.
 *
 * Presets are the capability's look catalogue. Picking one fills the colour and the glyph into the
 * form (those ARE form values, saved with it) and, when the preset names an image address, imports
 * it once through the same port. A refused import is reported and never undoes the fill.
 */
import { useRef, useState, type JSX } from 'react'
import { ImageIcon, Link2, Trash2, Upload, Crop } from 'lucide-react'
import {
  type ConfigImageField,
  type GroupImage,
  GroupImageSchema,
  type GroupImageCrop,
  type GroupImageRefusal,
  type GroupLookPreset,
} from '@dominevo/types'
import { useUiText } from '../contexts/ui-text'
import { useFieldRecord } from '../contexts/field-record'
import { useNotificationGroupsPresets } from '../generated/system-hooks'
import {
  useNotificationGroupsClearImage,
  useNotificationGroupsImportImageUrl,
  useNotificationGroupsRequestImageUpload,
  useNotificationGroupsSetImage,
  useNotificationGroupsSetImageCrop,
} from '../generated/system-hooks'
import { hubPath } from '../lib/hub-mount'
import { Button } from '../primitives/button'
import { FileInput } from '../primitives/file-input'
import { Input } from '../primitives/input'
import { useConfirm } from './confirm-dialog'
import { ImageCropDialog } from './image-crop-dialog'
import { centeredCrop } from './image-crop-math'
import { LookPresetPicker } from './look-preset-picker'

/** Why a call did not land: the store's / group's reason, or `failed` for a call that threw. */
export type ImageRefusal = GroupImageRefusal | 'failed'

/** A body staged as the group's original, waiting to be cropped. */
export type StageResult =
  | {
      readonly ok: true
      readonly artifactId: string
      readonly width?: number
      readonly height?: number
    }
  | { readonly ok: false; readonly reason: ImageRefusal }

export type ImageResult =
  | { readonly ok: true; readonly image: GroupImage | null }
  | { readonly ok: false; readonly reason: ImageRefusal }

/** The calls the control makes, already keyed by the record id. */
export interface ImageFieldPort {
  readonly upload: (file: File) => Promise<StageResult>
  readonly importUrl: (url: string) => Promise<StageResult>
  readonly setImage: (artifactId: string, crop: GroupImageCrop) => Promise<ImageResult>
  readonly setCrop: (crop: GroupImageCrop) => Promise<ImageResult>
  readonly clear: () => Promise<ImageResult>
}

/** The operator text of each refusal; the keys are literal so the catalogues can be checked. */
const REFUSAL_TEXT: Readonly<Record<ImageRefusal, { readonly key: string; readonly en: string }>> =
  {
    'too-large': {
      key: 'uiLibrary.imageField.refusal.tooLarge',
      en: 'The image is too large.',
    },
    empty: {
      key: 'uiLibrary.imageField.refusal.empty',
      en: 'The image is empty.',
    },
    'not-an-image': {
      key: 'uiLibrary.imageField.refusal.notAnImage',
      en: 'That file is not an image.',
    },
    'unsupported-format': {
      key: 'uiLibrary.imageField.refusal.unsupportedFormat',
      en: 'That image format is not supported.',
    },
    'too-many-for-owner': {
      key: 'uiLibrary.imageField.refusal.tooManyForOwner',
      en: 'There are too many images for this group. Try again in a moment.',
    },
    'unknown-source': {
      key: 'uiLibrary.imageField.refusal.unknownSource',
      en: 'The image is no longer available. Add it again.',
    },
    'not-yours': {
      key: 'uiLibrary.imageField.refusal.notYours',
      en: 'That image was added by someone else.',
    },
    'bad-crop': {
      key: 'uiLibrary.imageField.refusal.badCrop',
      en: 'That crop does not fit the image.',
    },
    'result-too-large': {
      key: 'uiLibrary.imageField.refusal.resultTooLarge',
      en: 'The cropped image is too large.',
    },
    'url-not-https': {
      key: 'uiLibrary.imageField.refusal.urlNotHttps',
      en: 'The address must start with https://.',
    },
    'url-invalid': {
      key: 'uiLibrary.imageField.refusal.urlInvalid',
      en: 'That is not a valid address.',
    },
    'url-refused-target': {
      key: 'uiLibrary.imageField.refusal.urlRefusedTarget',
      en: 'That address points to a private network, which is not allowed.',
    },
    'url-too-many-redirects': {
      key: 'uiLibrary.imageField.refusal.urlTooManyRedirects',
      en: 'The address redirects too many times.',
    },
    'url-unreachable': {
      key: 'uiLibrary.imageField.refusal.urlUnreachable',
      en: 'The address could not be reached.',
    },
    'url-not-an-image': {
      key: 'uiLibrary.imageField.refusal.urlNotAnImage',
      en: 'The address does not lead to an image.',
    },
    'ticket-refused': {
      key: 'uiLibrary.imageField.refusal.ticketRefused',
      en: 'The upload was refused. Try again.',
    },
    'mime-mismatch': {
      key: 'uiLibrary.imageField.refusal.mimeMismatch',
      en: 'The file content does not match its type.',
    },
    'device-required': {
      key: 'uiLibrary.imageField.refusal.deviceRequired',
      en: 'This media must belong to a device.',
    },
    'device-removed': {
      key: 'uiLibrary.imageField.refusal.deviceRemoved',
      en: 'The device this media belonged to was removed.',
    },
    'media-unavailable': {
      key: 'uiLibrary.imageField.refusal.mediaUnavailable',
      en: 'The media is no longer available.',
    },
    'reservation-closed': {
      key: 'uiLibrary.imageField.refusal.reservationClosed',
      en: 'The file arrived too late and was not kept.',
    },
    'user-required': {
      key: 'uiLibrary.imageField.refusal.userRequired',
      en: 'Sign in with a user account to add an image.',
    },
    'no-image': {
      key: 'uiLibrary.imageField.refusal.noImage',
      en: 'The group has no image.',
    },
    'not-this-groups': {
      key: 'uiLibrary.imageField.refusal.notThisGroups',
      en: 'That image belongs to another group.',
    },
    'derived-not-original': {
      key: 'uiLibrary.imageField.refusal.derivedNotOriginal',
      en: 'That is already a cropped image. Add the original again.',
    },
    failed: {
      key: 'uiLibrary.imageField.refusal.failed',
      en: 'The image could not be saved.',
    },
  }

const ARTIFACT_READ_PATH = '/addon/artifacts/a/'

/** Where an artifact's bytes are read (the hub's one route). */
export function artifactSrc(artifactId: string): string {
  return hubPath(`${ARTIFACT_READ_PATH}${artifactId}`)
}

/** The record's image as the form value holds it; the legacy asset shape reads as none. */
function readImage(value: unknown): GroupImage | null {
  const parsed = GroupImageSchema.safeParse(value)
  return parsed.success ? parsed.data : null
}

export interface ConfigImageFieldViewProps {
  readonly field: ConfigImageField
  /** The server-filled image under the field's key. */
  readonly value: unknown
  /** Null while the record has no id: the control then says "save first". */
  readonly port: ImageFieldPort | null
  readonly presets: readonly GroupLookPreset[]
  readonly disabled?: boolean
  /** Put values into the form (the preset's colour and glyph). */
  readonly fill: (patch: Readonly<Record<string, unknown>>) => void
  /** A write landed: the host may refresh its copy of the record. */
  readonly onChanged?: () => void
}

type Staged = { readonly artifactId: string; readonly crop?: GroupImageCrop }
type Crop = {
  readonly artifactId: string
  readonly initial?: GroupImageCrop
  readonly apply: (crop: GroupImageCrop) => Promise<ImageResult>
}

export function ConfigImageFieldView({
  field,
  value,
  port,
  presets,
  disabled,
  fill,
  onChanged,
}: ConfigImageFieldViewProps): JSX.Element {
  const t = useUiText()
  const confirm = useConfirm()
  const fileInput = useRef<HTMLInputElement | null>(null)
  // The image after a write of this control; the form value is the server's until it is read again.
  const [written, setWritten] = useState<{
    readonly image: GroupImage | null
  } | null>(null)
  const [address, setAddress] = useState('')
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState<string | null>(null)
  const [crop, setCrop] = useState<Crop | null>(null)
  const image = written === null ? readImage(value) : written.image
  const locked = disabled === true || port === null
  const aspect = field.aspect ?? 1

  const refusalText = (reason: ImageRefusal): string => {
    const entry = REFUSAL_TEXT[reason]
    return t(entry.key, entry.en)
  }

  /** The preset's colour and icon are already in the form; only its image was left out. */
  const presetRefused = (reason: string): string =>
    t(
      'uiLibrary.imageField.presetImageRefused',
      'The colour and icon are filled in, but the preset image was not imported: {{reason}}',
      { reason },
    )

  const landed = (result: ImageResult): string | null => {
    if (!result.ok) return refusalText(result.reason)
    setWritten({ image: result.image })
    onChanged?.()
    return null
  }

  /** A body just staged is cropped next; the dialog's Use writes it as the image. */
  const openCropFor = (staged: Staged & { readonly width?: number; readonly height?: number }) => {
    if (port === null) return
    const initial =
      staged.width !== undefined && staged.height !== undefined
        ? centeredCrop({ width: staged.width, height: staged.height })
        : undefined
    setCrop({
      artifactId: staged.artifactId,
      ...(initial !== undefined ? { initial } : {}),
      apply: (next) => port.setImage(staged.artifactId, next),
    })
  }

  const stage = async (run: () => Promise<StageResult>): Promise<void> => {
    setBusy(true)
    setMessage(null)
    try {
      const staged = await run()
      if (!staged.ok) {
        setMessage(refusalText(staged.reason))
        return
      }
      openCropFor(staged)
    } finally {
      setBusy(false)
    }
  }

  const onFile = (file: File | undefined): void => {
    if (file === undefined || port === null) return
    void stage(() => port.upload(file))
  }

  const importAddress = (): void => {
    if (port === null || address.trim() === '') return
    void stage(() => port.importUrl(address.trim()))
  }

  const clear = async (): Promise<void> => {
    if (port === null) return
    const ok = await confirm({
      title: t('uiLibrary.imageField.clearTitle', 'Remove image'),
      message: t(
        'uiLibrary.imageField.clearMessage',
        'The image is deleted and the group goes back to its icon.',
      ),
      confirmLabel: t('uiLibrary.imageField.clear', 'Remove image'),
      variant: 'danger',
    })
    if (!ok) return
    setBusy(true)
    try {
      setMessage(landed(await port.clear()))
    } finally {
      setBusy(false)
    }
  }

  const pickPreset = async (preset: GroupLookPreset): Promise<void> => {
    const patch: Record<string, unknown> = { color: preset.color }
    if (preset.glyph !== undefined) patch['glyph'] = preset.glyph
    fill(patch)
    setMessage(null)
    if (preset.imageUrl === undefined || port === null) return
    setBusy(true)
    try {
      const staged = await port.importUrl(preset.imageUrl)
      if (!staged.ok) {
        setMessage(presetRefused(refusalText(staged.reason)))
        return
      }
      const whole =
        staged.width !== undefined && staged.height !== undefined
          ? centeredCrop({ width: staged.width, height: staged.height })
          : { x: 0, y: 0, size: 1 }
      const result = await port.setImage(staged.artifactId, whole)
      const refusal = landed(result)
      if (refusal !== null) {
        setMessage(presetRefused(refusal))
      }
    } catch (error) {
      console.warn('[image field] preset image import failed', error)
      setMessage(presetRefused(refusalText('failed')))
    } finally {
      setBusy(false)
    }
  }

  const adjust = (): void => {
    if (port === null || image === null) return
    setCrop({
      artifactId: image.original.artifactId,
      initial: image.original.crop,
      apply: (next) => port.setCrop(next),
    })
  }

  return (
    <div className="space-y-3">
      {field.presets === true && (
        <LookPresetPicker
          presets={presets}
          busy={busy}
          disabled={disabled}
          onPick={(preset) => void pickPreset(preset)}
        />
      )}
      <div className="flex flex-wrap items-start gap-3">
        <div
          className="flex w-24 shrink-0 items-center justify-center overflow-hidden rounded-md border border-border bg-surface text-foreground-subtle"
          // ui-check-ok: the field's own aspect
          style={{ aspectRatio: aspect }}
        >
          {image === null ? (
            <ImageIcon
              className="h-6 w-6"
              aria-label={t('uiLibrary.imageField.none', 'No image')}
            />
          ) : (
            <img
              src={artifactSrc(image.artifactId)}
              alt={t('uiLibrary.imageField.current', 'Current image')}
              className="h-full w-full object-cover"
            />
          )}
        </div>
        <div className="min-w-0 flex-1 basis-56 space-y-2">
          <div className="flex flex-wrap gap-2">
            <Button
              variant="outline"
              size="sm"
              disabled={locked || busy}
              onClick={() => fileInput.current?.click()}
            >
              <Upload className="h-3.5 w-3.5" />
              {t('uiLibrary.imageField.upload', 'Upload image')}
            </Button>
            {image !== null && (
              <Button variant="outline" size="sm" disabled={locked || busy} onClick={adjust}>
                <Crop className="h-3.5 w-3.5" />
                {t('uiLibrary.imageField.adjust', 'Adjust crop')}
              </Button>
            )}
            {image !== null && (
              <Button
                variant="outline"
                size="sm"
                disabled={locked || busy}
                onClick={() => void clear()}
              >
                <Trash2 className="h-3.5 w-3.5" />
                {t('uiLibrary.imageField.clear', 'Remove image')}
              </Button>
            )}
            <FileInput
              ref={fileInput}
              accept="image/*"
              tabIndex={-1}
              aria-hidden="true"
              onChange={(e) => {
                onFile(e.target.files?.[0])
                e.target.value = ''
              }}
            />
          </div>
          <form
            className="flex gap-2"
            onSubmit={(e) => {
              e.preventDefault()
              importAddress()
            }}
          >
            <Input
              type="url"
              className="min-w-0 flex-1"
              aria-label={t('uiLibrary.imageField.address', 'Image address')}
              placeholder={t(
                'uiLibrary.imageField.addressPlaceholder',
                'https://example.com/logo.png',
              )}
              value={address}
              disabled={locked || busy}
              onChange={(e) => setAddress(e.target.value)}
            />
            <Button
              type="submit"
              variant="outline"
              size="sm"
              disabled={locked || busy || address.trim() === ''}
            >
              <Link2 className="h-3.5 w-3.5" />
              {t('uiLibrary.imageField.import', 'Import')}
            </Button>
          </form>
          {port === null && (
            <p className="text-caption text-foreground-subtle">
              {t('uiLibrary.imageField.saveFirst', 'Save the group first, then add an image.')}
            </p>
          )}
          {message !== null && (
            <p className="text-caption text-danger" role="alert">
              {message}
            </p>
          )}
        </div>
      </div>
      {crop !== null && (
        <ImageCropDialog
          src={artifactSrc(crop.artifactId)}
          {...(crop.initial !== undefined ? { initialCrop: crop.initial } : {})}
          aspect={aspect}
          onApply={async (next) => landed(await crop.apply(next))}
          onClose={() => setCrop(null)}
        />
      )}
    </div>
  )
}

/** Upload ticket → `PUT` of the raw file → the staged row's id and size. */
async function putBody(path: string, file: File): Promise<StageResult> {
  const response = await fetch(hubPath(`${ARTIFACT_READ_PATH}${path}`), {
    method: 'PUT',
    body: file,
    credentials: 'include',
    headers: { 'content-type': file.type },
  })
  const body: unknown = await response.json().catch(() => null)
  if (!response.ok || typeof body !== 'object' || body === null) {
    const reason: unknown =
      body !== null && typeof body === 'object' ? Reflect.get(body, 'reason') : null
    return { ok: false, reason: isRefusal(reason) ? reason : 'failed' }
  }
  const id: unknown = Reflect.get(body, 'id')
  if (typeof id !== 'string') return { ok: false, reason: 'failed' }
  const width: unknown = Reflect.get(body, 'width')
  const height: unknown = Reflect.get(body, 'height')
  return {
    ok: true,
    artifactId: id,
    ...(typeof width === 'number' ? { width } : {}),
    ...(typeof height === 'number' ? { height } : {}),
  }
}

function isRefusal(value: unknown): value is GroupImageRefusal {
  return typeof value === 'string' && Object.hasOwn(REFUSAL_TEXT, value)
}

const failed = { ok: false, reason: 'failed' } as const

/** The image field of a notification group: the capability's own methods, keyed by the group id. */
function NotificationGroupsImageField(props: {
  readonly field: ConfigImageField
  readonly value: unknown
  readonly disabled?: boolean
  readonly fill: ConfigImageFieldViewProps['fill']
}): JSX.Element {
  const { recordId, onChanged } = useFieldRecord()
  const presets = useNotificationGroupsPresets({}, { enabled: props.field.presets === true })
  const requestUpload = useNotificationGroupsRequestImageUpload()
  const importUrl = useNotificationGroupsImportImageUrl()
  const setImage = useNotificationGroupsSetImage()
  const setCrop = useNotificationGroupsSetImageCrop()
  const clear = useNotificationGroupsClearImage()

  const guard = async <T,>(run: () => Promise<T>): Promise<T | typeof failed> => {
    try {
      return await run()
    } catch (error) {
      console.warn('[image field] a group image call failed', error)
      return failed
    }
  }

  const port: ImageFieldPort | null =
    recordId === null
      ? null
      : {
          upload: (file) =>
            guard(async () => {
              const ticket = await requestUpload.mutateAsync({
                groupId: recordId,
              })
              return ticket.ok ? putBody(ticket.path, file) : ticket
            }),
          importUrl: (url) =>
            guard(async () => {
              const result = await importUrl.mutateAsync({
                groupId: recordId,
                url,
              })
              return result.ok
                ? {
                    ok: true,
                    artifactId: result.artifact.id,
                    ...(result.artifact.width !== undefined
                      ? { width: result.artifact.width }
                      : {}),
                    ...(result.artifact.height !== undefined
                      ? { height: result.artifact.height }
                      : {}),
                  }
                : result
            }),
          setImage: (artifactId, crop) =>
            guard(() => setImage.mutateAsync({ groupId: recordId, artifactId, crop })),
          setCrop: (crop) => guard(() => setCrop.mutateAsync({ groupId: recordId, crop })),
          clear: () => guard(() => clear.mutateAsync({ groupId: recordId })),
        }

  return (
    <ConfigImageFieldView
      field={props.field}
      value={props.value}
      port={port}
      presets={presets.data?.presets ?? []}
      disabled={props.disabled}
      fill={props.fill}
      {...(onChanged !== undefined ? { onChanged } : {})}
    />
  )
}

export interface ConfigImageFieldControlProps {
  readonly field: ConfigImageField
  readonly value: unknown
  readonly disabled?: boolean
  readonly fill: ConfigImageFieldViewProps['fill']
}

type ImagePortComponent = (props: ConfigImageFieldControlProps) => JSX.Element

/** One entry per capability that owns the image methods an image field writes through. */
const IMAGE_FIELD_PORTS: Readonly<Record<string, ImagePortComponent>> = {
  'notification-groups': NotificationGroupsImageField,
}

/** The control for a `type: 'image'` field: the owning capability decides which port draws it. */
export function ConfigImageFieldControl(props: ConfigImageFieldControlProps): JSX.Element {
  const t = useUiText()
  const Port = Object.hasOwn(IMAGE_FIELD_PORTS, props.field.cap)
    ? IMAGE_FIELD_PORTS[props.field.cap]
    : undefined
  if (Port !== undefined) return <Port {...props} />
  return (
    <p className="text-caption text-foreground-muted" role="status">
      {t('uiLibrary.imageField.unsupported', 'This image field is not supported here.')}
    </p>
  )
}
