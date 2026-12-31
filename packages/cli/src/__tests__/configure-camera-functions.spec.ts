import { CAMERA_SWITCH_ORDER } from '@dominevo/types'
import { describe, expect, it } from 'vitest'
import { type CameraFunctionsArgs, cameraFunctions } from '../mcp/configure-camera-functions.js'
import {
  asProtectedTier,
  dryRunOf,
  type GatedHub,
  gatedHub,
  signedInAs,
  writes,
} from './configure-fixtures.js'

const BANDS = [{ days: [1], start: '00:00', end: '23:59', mode: 'continuous' }]

const answers = (): { [path: string]: unknown } => ({
  'deviceManager.getDevice': { id: 7, name: 'Porch', type: 'camera', disabled: false },
  'deviceManager.getBindings': {
    deviceId: 7,
    entries: [
      { capName: 'detection-pipeline', providerAddonId: 'detector', nativeAddonId: 'cam' },
      { capName: 'privacy-mask', providerAddonId: 'cam', nativeAddonId: 'cam' },
    ],
  },
  'deviceManager.listBindableCapsForDeviceType': [
    { capName: 'detection-pipeline', wrappers: ['other-detector', 'detector'] },
    { capName: 'pipeline-analytics', wrappers: ['analytics'] },
  ],
  'recordingArchive.getDeviceConfig': {
    enabled: true,
    bands: BANDS,
    retention: { maxAgeDays: 9 },
    futureField: 'kept',
  },
  'notificationRules.listDeviceMutes': { mutedDeviceIds: [] },
  'privacyMask.getOptions': { maxRegions: 4, supportedShapes: ['rect'], supportsAudioMute: true },
  'privacyMask.getStatus': { enabled: true, regions: [{}], audioEnabled: true },
  'pipelineOrchestrator.getCameraStatus': {
    deviceId: 7,
    assignment: { sourceNodeId: 'node-b' },
  },
  'streamBroker.getDeviceAudioMute': { muted: false, appliedBrokers: 1 },
  'deviceManager.setDisabled': null,
  'deviceManager.setWrapperActive': null,
  'recordingArchive.setDeviceConfig': null,
  'notificationRules.setDeviceMuted': { success: true },
  'privacyMask.setMask': null,
  'privacyMask.setAudioEnabled': null,
  'streamBroker.setDeviceAudioMute': { muted: true, appliedBrokers: 1 },
})

/** The `privacy` line of a preview. */
const privacyOf = (preview: unknown): string =>
  typeof preview === 'object' && preview !== null && 'privacy' in preview
    ? String(preview.privacy)
    : ''

const hub = (over: { [path: string]: unknown } = {}): GatedHub =>
  gatedHub({ ...answers(), ...over })
const preview = async (h: GatedHub, args: CameraFunctionsArgs) =>
  dryRunOf(await cameraFunctions(h.ctx, args, undefined))

describe('configure_camera_functions', () => {
  it('without a change lists every function the system has, with why one is not offered', async () => {
    const h = hub()
    const out = await cameraFunctions(h.ctx, { deviceId: 7 }, undefined)
    expect(out).toMatchObject({ status: 'ok', camera: { deviceId: 7, name: 'Porch' } })
    const body = JSON.stringify(out)
    for (const id of CAMERA_SWITCH_ORDER) expect(body).toContain(`"${id}"`)
    expect(writes(h.calls)).toEqual([])
  })

  it.each([
    ['stream-broker', 'deviceManager.setDisabled', { deviceId: 7, disabled: true }],
    [
      'object-detection',
      'deviceManager.setWrapperActive',
      {
        deviceId: 7,
        capName: 'detection-pipeline',
        // The one that serves the camera, not the first that could.
        wrapperAddonId: 'detector',
        active: false,
      },
    ],
    [
      'recording',
      'recordingArchive.setDeviceConfig',
      {
        deviceId: 7,
        config: {
          enabled: false,
          bands: BANDS,
          retention: { maxAgeDays: 9 },
          futureField: 'kept',
        },
      },
    ],
    ['notifications', 'notificationRules.setDeviceMuted', { deviceId: 7, muted: true }],
    ['privacy-mask', 'privacyMask.setMask', { deviceId: 7, patch: { enabled: false } }],
    ['device-audio', 'privacyMask.setAudioEnabled', { deviceId: 7, enabled: false }],
    [
      'broker-audio',
      'streamBroker.setDeviceAudioMute',
      { deviceId: 7, muted: true, nodeId: 'node-b' },
    ],
  ])('%s off writes only its own authority', async (id, path, input) => {
    const h = hub()
    const args = { deviceId: 7, functions: { [id]: false } }
    const dry = await preview(h, args)
    expect(dry.describe).toMatchObject({ changes: [{ function: id, from: 'on', to: 'off' }] })
    expect(writes(h.calls)).toEqual([])
    expect((await cameraFunctions(h.ctx, args, dry.token)).status).toBe('executed')
    expect(writes(h.calls)).toEqual([{ method: 'POST', path, input }])
  })

  it('switching one on binds a wrapper that provides it', async () => {
    const h = hub()
    const args = { deviceId: 7, functions: { 'event-saving': true } }
    const dry = await preview(h, args)
    await cameraFunctions(h.ctx, args, dry.token)
    expect(writes(h.calls)[0]?.input).toEqual({
      deviceId: 7,
      capName: 'pipeline-analytics',
      wrapperAddonId: 'analytics',
      active: true,
    })
  })

  it('never calls the deprecated switch group', async () => {
    const h = hub()
    const args = { deviceId: 7, functions: { recording: false } }
    await cameraFunctions(h.ctx, args, (await preview(h, args)).token)
    expect(h.calls.filter((c) => c.path.endsWith('CameraSwitches'))).toEqual([])
    expect(h.calls.filter((c) => c.path.endsWith('setCameraSwitch'))).toEqual([])
  })

  it('says in plain words that recording stops', async () => {
    const dry = await preview(hub(), { deviceId: 7, functions: { recording: false } })
    expect(JSON.stringify(dry.describe)).toContain(
      'Recording of \\"Porch\\" STOPS: no new video of this camera is saved',
    )
  })

  it('refuses an unknown function and one this camera does not have, each with its reason', async () => {
    const h = hub()
    const unknown = await preview(h, { deviceId: 7, functions: { faces: false } })
    expect(unknown.token).toBeUndefined()
    expect(JSON.stringify(unknown.describe)).toMatch(/faces.*object-detection/)
    const absent = await preview(h, {
      deviceId: 7,
      functions: { recording: false, 'audio-analysis': true },
    })
    expect(absent.token).toBeUndefined()
    expect(JSON.stringify(absent.describe)).toMatch(/audio-analysis.*does not have/)
  })

  it('a state that could not be read is said, never taken for off, and is not applied', async () => {
    const h = hub({ 'recordingArchive.getDeviceConfig': new Error('timed out') })
    const dry = await preview(h, { deviceId: 7, functions: { recording: true } })
    expect(dry.token).toBeUndefined()
    expect(JSON.stringify(dry.describe)).toMatch(/recording.*could not be read.*timed out/)
  })

  it('a failed read of one function does not block another', async () => {
    const h = hub({ 'recordingArchive.getDeviceConfig': new Error('timed out') })
    const dry = await preview(h, { deviceId: 7, functions: { notifications: false } })
    expect(dry.token).toBeDefined()
  })

  it('refuses a device that is not a camera, one that is not there, and a change that changes nothing', async () => {
    const lamp = { id: 7, name: 'Lamp', type: 'light', disabled: false }
    const says = async (
      over: { [path: string]: unknown },
      functions: { [id: string]: boolean },
    ) => {
      const dry = await preview(hub(over), { deviceId: 7, functions })
      expect(dry.token).toBeUndefined()
      return JSON.stringify(dry.describe)
    }
    expect(await says({ 'deviceManager.getDevice': lamp }, { recording: false })).toContain(
      'not a camera',
    )
    expect(await says({ 'deviceManager.getDevice': null }, { recording: false })).toContain(
      'no such device',
    )
    expect(await says({}, { recording: true })).toContain('nothing to change')
  })

  it('a function somebody else switched in between is noticed', async () => {
    let muted: number[] = []
    const h = hub({ 'notificationRules.listDeviceMutes': () => ({ mutedDeviceIds: muted }) })
    const args = { deviceId: 7, functions: { notifications: false, recording: false } }
    const dry = await preview(h, args)
    muted = [7]
    const out = await cameraFunctions(h.ctx, args, dry.token)
    expect(out.status).toBe('refused')
    expect(writes(h.calls)).toEqual([])
  })

  it('switches the camera itself off last, so its own controls are still reachable', async () => {
    const h = hub()
    const args = { deviceId: 7, functions: { 'stream-broker': false, 'device-audio': false } }
    await cameraFunctions(h.ctx, args, (await preview(h, args)).token)
    expect(writes(h.calls).map((c) => c.path)).toEqual([
      'privacyMask.setAudioEnabled',
      'deviceManager.setDisabled',
    ])
  })

  it('says what was already applied when a later write fails', async () => {
    const h = hub({ 'notificationRules.setDeviceMuted': new Error('store busy') })
    const args = { deviceId: 7, functions: { recording: false, notifications: false } }
    const dry = await preview(h, args)
    await expect(cameraFunctions(h.ctx, args, dry.token)).rejects.toThrow(
      /store busy.*already applied: recording/,
    )
  })

  it('a token is bound to the login that previewed', async () => {
    const h = hub()
    const args = { deviceId: 7, functions: { recording: false } }
    const outcome = await h.ctx.hub()
    if (!outcome.ok) throw new Error('no session')
    const as = (username: string) => ({
      ...h.ctx,
      hub: async () => ({ ...outcome, connection: { ...outcome.connection, username } }),
    })
    const { token } = dryRunOf(await cameraFunctions(as('anna'), args, undefined))
    const out = await cameraFunctions(as('bruno'), args, token)
    expect(out).toMatchObject({ status: 'refused' })
    expect(writes(h.calls)).toEqual([])
  })

  it('a confirmation works only on the hub that was previewed', async () => {
    const h = hub()
    const args = { deviceId: 7, functions: { recording: false } }
    const { token } = await preview(h, args)
    const elsewhere = await signedInAs(h.ctx, { server: 'https://other.example.test' })
    expect(await cameraFunctions(elsewhere, args, token)).toMatchObject({ status: 'refused' })
    expect(writes(h.calls)).toEqual([])
  })

  it('the privacy mask going off says first what becomes visible and recorded', async () => {
    const dry = await preview(hub(), { deviceId: 7, functions: { 'privacy-mask': false } })
    const body = JSON.stringify(dry.describe)
    expect(body.indexOf('VISIBLE')).toBeGreaterThan(-1)
    expect(body.indexOf('VISIBLE')).toBeLessThan(body.indexOf('"action"'))
    expect(body).toContain('RECORDED')
  })

  it('with recording off, the privacy mask preview says no video is saved until it is on', async () => {
    const h = hub({
      'recordingArchive.getDeviceConfig': { enabled: false, bands: BANDS },
    })
    const dry = await preview(h, { deviceId: 7, functions: { 'privacy-mask': false } })
    expect(JSON.stringify(dry.describe)).toContain('no video is saved until recording is on')
  })

  const BINDINGS = (...caps: string[]) => ({
    deviceId: 7,
    entries: ['privacy-mask', ...caps].map((capName) => ({
      capName,
      providerAddonId: capName === 'privacy-mask' ? 'cam' : 'x',
      nativeAddonId: 'cam',
    })),
  })
  const ALL_ON = BINDINGS('detection-pipeline', 'pipeline-analytics')
  const recordingIs = (enabled: boolean, bands: unknown[] = BANDS) => ({
    'recordingArchive.getDeviceConfig': { enabled, bands },
  })
  const MUTED = { 'notificationRules.listDeviceMutes': { mutedDeviceIds: [7] } }

  it.each<[string, { [path: string]: unknown }, { [id: string]: boolean }, string]>([
    [
      'everything on',
      { 'deviceManager.getBindings': ALL_ON },
      {},
      'live view, detection, saved events, notification pictures, recordings',
    ],
    [
      'recording on without a schedule',
      { 'deviceManager.getBindings': ALL_ON, ...recordingIs(true, []) },
      {},
      'live view, detection, saved events, notification pictures',
    ],
    [
      'recording off',
      { 'deviceManager.getBindings': ALL_ON, ...recordingIs(false) },
      {},
      'live view, detection, saved events, notification pictures',
    ],
    [
      'recording switched off by this call',
      { 'deviceManager.getBindings': ALL_ON },
      { recording: false },
      'live view, detection, saved events, notification pictures',
    ],
    [
      'detection off',
      { 'deviceManager.getBindings': BINDINGS('pipeline-analytics') },
      {},
      'live view, saved events, notification pictures, recordings',
    ],
    [
      'event saving switched off by this call',
      { 'deviceManager.getBindings': ALL_ON },
      { 'event-saving': false },
      'live view, detection, notification pictures, recordings',
    ],
    [
      'notifications muted',
      { 'deviceManager.getBindings': ALL_ON, ...MUTED },
      {},
      'live view, detection, saved events, recordings',
    ],
    [
      'nothing else on',
      { 'deviceManager.getBindings': BINDINGS(), ...MUTED, ...recordingIs(false) },
      {},
      'live view',
    ],
  ])('the mask going off names what gets the picture: %s', async (_name, over, also, reach) => {
    const h = hub({
      'deviceManager.listBindableCapsForDeviceType': [
        { capName: 'detection-pipeline', wrappers: ['x'] },
        { capName: 'pipeline-analytics', wrappers: ['x'] },
      ],
      ...over,
    })
    const dry = await preview(h, { deviceId: 7, functions: { 'privacy-mask': false, ...also } })
    const said = privacyOf(dry.describe)
    expect(said).toContain(`VISIBLE in: ${reach}.`)
    expect(said.includes('RECORDED')).toBe(reach.includes('recordings'))
  })

  it('the mask and the camera going off together says nothing is shown or saved now', async () => {
    const dry = await preview(hub(), {
      deviceId: 7,
      functions: { 'privacy-mask': false, 'stream-broker': false },
    })
    const said = privacyOf(dry.describe)
    expect(said).toContain('nothing is shown or saved now')
    expect(said).toContain('Once the camera is on')
    expect(said).not.toContain('is RECORDED from now on')
  })

  it('a failed write and a failed read redact a credential in the hub message', async () => {
    const leak = new Error('PUT https://bob:s3cretpw@example.com/hook refused')
    const write = hub({ 'notificationRules.setDeviceMuted': leak })
    const args = { deviceId: 7, functions: { notifications: false } }
    const dry = await preview(write, args)
    const thrown = await cameraFunctions(write.ctx, args, dry.token).then(
      () => '',
      (err: unknown) => String(err),
    )
    expect(thrown).toContain('example.com')
    expect(thrown).not.toContain('s3cretpw')
    for (const path of ['deviceManager.getDevice', 'recordingArchive.getDeviceConfig']) {
      const h = hub({ [path]: leak })
      for (const functions of [undefined, { recording: false }]) {
        const out = await cameraFunctions(
          h.ctx,
          { deviceId: 7, ...(functions === undefined ? {} : { functions }) },
          undefined,
        )
        expect(JSON.stringify(out)).toContain('example.com')
        expect(JSON.stringify(out)).not.toContain('s3cretpw')
      }
    }
  })

  it.each([
    ['privacyMask.getOptions'],
    ['privacyMask.getStatus'],
  ])('a failed read of %s is said and the mask is not switched', async (path) => {
    const h = hub({ [path]: new Error('timed out') })
    const dry = await preview(h, { deviceId: 7, functions: { 'privacy-mask': false } })
    expect(dry.token).toBeUndefined()
    expect(JSON.stringify(dry.describe)).toMatch(/privacy-mask.*could not be read.*timed out/)
    expect(writes(h.calls)).toEqual([])
  })

  it('a write that timed out is not confirmed, and the functions not attempted are listed', async () => {
    const h = hub({
      'notificationRules.setDeviceMuted': new Error('hub request timed out after 60000ms'),
    })
    const args = {
      deviceId: 7,
      functions: { recording: false, notifications: false, 'device-audio': false },
    }
    const dry = await preview(h, args)
    await expect(cameraFunctions(h.ctx, args, dry.token)).rejects.toThrow(
      /notifications: not confirmed, read it again.*already applied: recording off.*not attempted: device-audio/,
    )
  })

  it.each([
    [true, { 'stream-broker': false, recording: true }],
    [false, { recording: true }],
  ])('recording switched on for a camera that is off promises no recording (%#)', async (cameraOnNow, functions) => {
    const h = hub({
      'deviceManager.getDevice': {
        id: 7,
        name: 'Porch',
        type: 'camera',
        disabled: !cameraOnNow,
      },
      'recordingArchive.getDeviceConfig': { enabled: false, bands: BANDS },
    })
    const body = JSON.stringify((await preview(h, { deviceId: 7, functions })).describe)
    expect(body).toContain('nothing is recorded until the camera is on')
    expect(body).not.toContain('starts again')
  })

  it('a recording schedule changed after the preview asks for a new preview', async () => {
    let bands: unknown[] = BANDS
    const h = hub({ 'recordingArchive.getDeviceConfig': () => ({ enabled: true, bands }) })
    const args = { deviceId: 7, functions: { recording: false } }
    const dry = await preview(h, args)
    bands = []
    expect(await cameraFunctions(h.ctx, args, dry.token)).toMatchObject({ status: 'refused' })
    expect(writes(h.calls)).toEqual([])
  })

  it('a change that lands between the last check and the write is not overwritten', async () => {
    let reads = 0
    const h = hub({
      // Preview, check at the confirmation, then the read the write is built on.
      'recordingArchive.getDeviceConfig': () => ({
        enabled: true,
        bands: ++reads < 3 ? BANDS : [],
      }),
    })
    const args = { deviceId: 7, functions: { recording: false } }
    const dry = await preview(h, args)
    expect(await cameraFunctions(h.ctx, args, dry.token)).toMatchObject({ status: 'refused' })
    expect(writes(h.calls)).toEqual([])
  })

  it('a login that is not an administrator is refused before any read', async () => {
    const h = hub()
    const ctx = await asProtectedTier(h.ctx)
    for (const args of [{ deviceId: 7 }, { deviceId: 7, functions: { recording: false } }]) {
      const out = await cameraFunctions(ctx, args, undefined)
      expect(out).toMatchObject({ status: 'refused' })
      expect(JSON.stringify(out)).toContain('administrator')
    }
    expect(h.calls).toEqual([])
  })
})
