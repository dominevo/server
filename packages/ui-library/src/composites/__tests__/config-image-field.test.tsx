// @vitest-environment jsdom
/// <reference types="@testing-library/jest-dom" />
/**
 * The `image` field of a group's look (planning#1259 S2.4).
 *
 * Disarm: write the picked preset's colour only (drop the glyph) and "fills colour and glyph" fails;
 * call `importUrl` before `fill` and "a refused import never blocks the fill" can still pass, but
 * leaving it out of the `catch`/refusal branch fails "reports the refusal". Route the address through
 * anything but the cap's `importImageUrl` and "goes through importImageUrl" fails.
 */
import type { ConfigImageField, GroupLookPreset } from '@dominevo/types'
import * as jestDomMatchers from '@testing-library/jest-dom/matchers'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { FieldRecordProvider } from '../../contexts/field-record'
import { ConfirmDialogProvider } from '../confirm-dialog'
import {
  ConfigImageFieldControl,
  ConfigImageFieldView,
  type ImageFieldPort,
} from '../config-image-field'

expect.extend(jestDomMatchers)

const calls = {
  importUrl: vi.fn(),
  setImage: vi.fn(),
  requestUpload: vi.fn(),
  setCrop: vi.fn(),
  clear: vi.fn(),
}
let presets: readonly GroupLookPreset[] = []

vi.mock('../../generated/system-hooks', () => ({
  useNotificationGroupsPresets: () => ({ data: { presets } }),
  useNotificationGroupsImportImageUrl: () => ({ mutateAsync: calls.importUrl }),
  useNotificationGroupsSetImage: () => ({ mutateAsync: calls.setImage }),
  useNotificationGroupsRequestImageUpload: () => ({ mutateAsync: calls.requestUpload }),
  useNotificationGroupsSetImageCrop: () => ({ mutateAsync: calls.setCrop }),
  useNotificationGroupsClearImage: () => ({ mutateAsync: calls.clear }),
}))

const FIELD: ConfigImageField = {
  type: 'image',
  key: 'image',
  label: 'Image',
  cap: 'notification-groups',
  presets: true,
}

const STAGED = { ok: true, artifactId: 'art_staged', width: 1200, height: 800 } as const

const WITH_IMAGE = {
  artifactId: 'art_SSSSSSSSSSSSSSSSSSSSSS',
  original: { artifactId: 'art_OOOOOOOOOOOOOOOOOOOOOO', crop: { x: 0.1, y: 0, size: 0.9 } },
}

const PRESET_WITH_IMAGE: GroupLookPreset = {
  id: 'service-a',
  name: 'Service A',
  glyph: 'gear',
  color: '#E57000',
  family: 'service',
  imageUrl: 'https://example.com/logo-a.png',
}
const PRESET_COLOUR_ONLY: GroupLookPreset = {
  id: 'service-b',
  name: 'Service B',
  color: '#6F42C1',
  family: 'service',
}

function port(overrides: Partial<ImageFieldPort> = {}): ImageFieldPort {
  return {
    upload: vi.fn(async () => STAGED),
    importUrl: vi.fn(async () => STAGED),
    setImage: vi.fn(async () => ({ ok: true, image: WITH_IMAGE }) as const),
    setCrop: vi.fn(async () => ({ ok: true, image: WITH_IMAGE }) as const),
    clear: vi.fn(async () => ({ ok: true, image: null }) as const),
    ...overrides,
  }
}

function renderView(props: {
  port: ImageFieldPort | null
  presets?: readonly GroupLookPreset[]
  fill?: (patch: Readonly<Record<string, unknown>>) => void
  onChanged?: () => void
  value?: unknown
}) {
  return render(
    <ConfirmDialogProvider>
      <ConfigImageFieldView
        field={FIELD}
        value={props.value ?? null}
        port={props.port}
        presets={props.presets ?? []}
        fill={props.fill ?? (() => undefined)}
        {...(props.onChanged !== undefined ? { onChanged: props.onChanged } : {})}
      />
    </ConfirmDialogProvider>,
  )
}

beforeAll(() => {
  // jsdom has no modal dialog: the crop dialog opens through these.
  HTMLDialogElement.prototype.showModal = function showModal(this: HTMLDialogElement) {
    this.setAttribute('open', '')
  }
  HTMLDialogElement.prototype.close = function close(this: HTMLDialogElement) {
    this.removeAttribute('open')
  }
})

beforeEach(() => {
  for (const call of Object.values(calls)) call.mockReset()
  presets = []
})

describe('preset fill', () => {
  it('fills colour and glyph into the form and imports the preset image once', async () => {
    const fill = vi.fn()
    const p = port()
    const onChanged = vi.fn()
    renderView({ port: p, presets: [PRESET_WITH_IMAGE], fill, onChanged })
    fireEvent.click(screen.getByRole('button', { name: 'Service A' }))
    expect(fill).toHaveBeenCalledWith({ color: '#E57000', glyph: 'gear' })
    await waitFor(() => expect(p.setImage).toHaveBeenCalledTimes(1))
    expect(p.importUrl).toHaveBeenCalledTimes(1)
    expect(p.importUrl).toHaveBeenCalledWith('https://example.com/logo-a.png')
    // The imported original is made the image with the biggest centred square (a 3:2 picture).
    expect(p.setImage).toHaveBeenCalledWith('art_staged', { x: 0.1666, y: 0, size: 1 })
    await waitFor(() => expect(onChanged).toHaveBeenCalledTimes(1))
  })

  it('a preset without an image fills the colour and imports nothing', () => {
    const fill = vi.fn()
    const p = port()
    renderView({ port: p, presets: [PRESET_COLOUR_ONLY], fill })
    fireEvent.click(screen.getByRole('button', { name: 'Service B' }))
    expect(fill).toHaveBeenCalledWith({ color: '#6F42C1' })
    expect(p.importUrl).not.toHaveBeenCalled()
  })

  it('a refused import is reported with its translated reason and never blocks the fill', async () => {
    const fill = vi.fn()
    const p = port({
      importUrl: vi.fn(async () => ({ ok: false, reason: 'url-unreachable' }) as const),
    })
    renderView({ port: p, presets: [PRESET_WITH_IMAGE], fill })
    fireEvent.click(screen.getByRole('button', { name: 'Service A' }))
    expect(fill).toHaveBeenCalledWith({ color: '#E57000', glyph: 'gear' })
    expect(await screen.findByRole('alert')).toHaveTextContent('The address could not be reached.')
    expect(p.setImage).not.toHaveBeenCalled()
  })

  it('a record that is not saved still takes the colour and glyph, and imports nothing', () => {
    const fill = vi.fn()
    renderView({ port: null, presets: [PRESET_WITH_IMAGE], fill })
    fireEvent.click(screen.getByRole('button', { name: 'Service A' }))
    expect(fill).toHaveBeenCalledWith({ color: '#E57000', glyph: 'gear' })
  })
})

describe('save first', () => {
  it('a record with no id disables every image control and says why', () => {
    renderView({ port: null })
    expect(screen.getByRole('button', { name: 'Upload image' })).toBeDisabled()
    expect(screen.getByLabelText('Image address')).toBeDisabled()
    expect(screen.getByText('Save the group first, then add an image.')).toBeInTheDocument()
  })

  it('through the field, no record id means no cap call at all', () => {
    render(
      <ConfirmDialogProvider>
        <FieldRecordProvider recordId={null}>
          <ConfigImageFieldControl field={FIELD} value={null} fill={() => undefined} />
        </FieldRecordProvider>
      </ConfirmDialogProvider>,
    )
    expect(screen.getByLabelText('Image address')).toBeDisabled()
    expect(calls.importUrl).not.toHaveBeenCalled()
  })
})

describe('import by address', () => {
  it('goes through the capability importImageUrl, keyed by the record id', async () => {
    calls.importUrl.mockResolvedValue({
      ok: true,
      artifact: { id: 'art_staged', width: 1200, height: 800 },
    })
    render(
      <ConfirmDialogProvider>
        <FieldRecordProvider recordId="group-everyone">
          <ConfigImageFieldControl field={FIELD} value={null} fill={() => undefined} />
        </FieldRecordProvider>
      </ConfirmDialogProvider>,
    )
    fireEvent.change(screen.getByLabelText('Image address'), {
      target: { value: 'https://example.com/pic.png' },
    })
    fireEvent.click(screen.getByRole('button', { name: 'Import' }))
    await waitFor(() => expect(calls.importUrl).toHaveBeenCalledTimes(1))
    expect(calls.importUrl).toHaveBeenCalledWith({
      groupId: 'group-everyone',
      url: 'https://example.com/pic.png',
    })
    // Nothing is written until the person accepts the crop.
    expect(calls.setImage).not.toHaveBeenCalled()
  })

  it('a refusal of the address is shown in words', async () => {
    calls.importUrl.mockResolvedValue({ ok: false, reason: 'url-not-https' })
    render(
      <ConfirmDialogProvider>
        <FieldRecordProvider recordId="group-everyone">
          <ConfigImageFieldControl field={FIELD} value={null} fill={() => undefined} />
        </FieldRecordProvider>
      </ConfirmDialogProvider>,
    )
    fireEvent.change(screen.getByLabelText('Image address'), {
      target: { value: 'http://example.com/pic.png' },
    })
    fireEvent.click(screen.getByRole('button', { name: 'Import' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('must start with https://')
  })
})

describe('current image', () => {
  it('shows the server-filled image and offers re-crop and removal; none offers neither', () => {
    const { unmount } = renderView({ port: port(), value: WITH_IMAGE })
    expect(screen.getByRole('img', { name: 'Current image' })).toHaveAttribute(
      'src',
      expect.stringContaining('art_SSSSSSSSSSSSSSSSSSSSSS'),
    )
    expect(screen.getByRole('button', { name: 'Adjust crop' })).toBeEnabled()
    unmount()
    renderView({ port: port(), value: null })
    expect(screen.queryByRole('button', { name: 'Adjust crop' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Remove image' })).toBeNull()
  })

  it('the legacy asset shape reads as no image', () => {
    renderView({ port: port(), value: { hash: 'abc', mime: 'image/png' } })
    expect(screen.queryByRole('img', { name: 'Current image' })).toBeNull()
  })
})

describe('an unregistered capability', () => {
  it('says the field is not supported instead of rendering nothing', () => {
    render(
      <ConfigImageFieldControl
        field={{ ...FIELD, cap: 'some-other-cap' }}
        value={null}
        fill={() => undefined}
      />,
    )
    expect(screen.getByRole('status')).toHaveTextContent('not supported here')
  })
})
