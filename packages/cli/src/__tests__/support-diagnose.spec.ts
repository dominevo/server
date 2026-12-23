import { describe, expect, it } from 'vitest'
import { diagnoseAccelerator, supportDiagnoseAccelerator } from '../mcp/support-accelerator.js'
import { diagnoseCamera, supportDiagnoseCamera } from '../mcp/support-camera.js'
import { fakeHub, noSessionContext } from './ops-fake-hub.js'

const ultra = {
  platform: 'linux',
  arch: 'x64',
  cpuModel: 'Intel(R) Core(TM) Ultra 7 265K',
  cpuCores: 20,
  totalRAM_MB: 64000,
  availableRAM_MB: 30000,
  gpu: { type: 'intel', name: 'Arc' },
  npu: { type: 'intel-npu' },
}

const device = (key: string, over: object = {}): object => ({
  key,
  backend: key.split(':')[0],
  device: key.split(':')[1] ?? 'cpu',
  available: true,
  presence: 'present',
  enabled: true,
  exclusion: null,
  defaultModelId: 'yolov9m-320',
  ...over,
})

function hubWith(devices: readonly object[], hardware: object | Error = ultra) {
  return fakeHub({
    'platformProbe.getHardware': hardware,
    'pipelineOrchestrator.getNodeInferenceDevices': {
      reachable: true,
      devices,
    },
  })
}

describe('support_diagnose_accelerator', () => {
  it('answers no-session without a hub', async () => {
    expect(
      await supportDiagnoseAccelerator(noSessionContext(), {
        nodeId: 'hub',
        expected: 'intel-npu',
      }),
    ).toMatchObject({ status: 'no-session' })
  })

  it('ok: the runtime offers the device, available and enabled', async () => {
    const { ctx } = hubWith([device('openvino:npu')])
    const out = await supportDiagnoseAccelerator(ctx, {
      nodeId: 'hub',
      expected: 'intel-npu',
    })
    expect(out).toMatchObject({
      verdict: 'ok',
      matchedDevices: ['openvino:npu'],
    })
  })

  it('misconfigured: the probe sees the NPU but the runtime does not offer it -> /dev/accel steps', async () => {
    const { ctx } = hubWith([device('cpu')])
    const out = await supportDiagnoseAccelerator(ctx, {
      nodeId: 'hub',
      expected: 'intel-npu',
    })
    if (out.status !== 'ok') throw new Error('expected ok')
    expect(out.verdict).toBe('misconfigured')
    expect(out.summary).toContain('probe sees the hardware')
    expect(out.fixSteps.join('\n')).toContain('/dev/accel')
    expect(out.fixSteps.join('\n')).toContain('intel-latest')
  })

  it('misconfigured: an offered device that is listed but not available names the driver steps', async () => {
    const { ctx } = hubWith([device('openvino:gpu', { available: false, presence: 'absent' })])
    const out = await supportDiagnoseAccelerator(ctx, {
      nodeId: 'hub',
      expected: 'intel-igpu',
    })
    if (out.status !== 'ok') throw new Error('expected ok')
    expect(out.verdict).toBe('misconfigured')
    expect(out.fixSteps.join('\n')).toContain('/dev/dri')
  })

  it('a Coral that is present but not enabled is misconfigured and says how to enable it (D912)', async () => {
    const { ctx } = hubWith([device('edgetpu:usb', { enabled: false })])
    const out = await supportDiagnoseAccelerator(ctx, {
      nodeId: 'hub',
      expected: 'coral-usb',
    })
    if (out.status !== 'ok') throw new Error('expected ok')
    expect(out.verdict).toBe('misconfigured')
    expect(out.fixSteps.join('\n')).toContain('enabled by default')
    expect(out.optIn.length).toBeGreaterThan(0)
  })

  it('a missing Coral USB cites the bus passthrough AND the cgroup rule from the install rules', async () => {
    const { ctx } = hubWith([device('cpu')])
    const out = await supportDiagnoseAccelerator(ctx, {
      nodeId: 'hub',
      expected: 'coral-usb',
    })
    if (out.status !== 'ok') throw new Error('expected ok')
    const text = out.fixSteps.join('\n')
    expect(text).toContain('/dev/bus/usb')
    expect(text).toContain('c 189:* rmw')
    expect(out.mustNotOmit.join('\n')).toContain('Coral USB')
  })

  it('NVIDIA present, no cuda device: misconfigured, with the toolkit steps and the nvidia tag', async () => {
    const { ctx } = hubWith([device('cpu')], {
      ...ultra,
      gpu: { type: 'nvidia', name: 'NVIDIA GeForce RTX 3060' },
    })
    const out = await supportDiagnoseAccelerator(ctx, { nodeId: 'hub', expected: 'nvidia' })
    if (out.status !== 'ok') throw new Error('expected ok')
    expect(out.verdict).toBe('misconfigured')
    const steps = out.fixSteps.join('\n')
    expect(steps).toContain('--gpus all')
    expect(steps).toContain('NVIDIA_DRIVER_CAPABILITIES=compute,video,utility')
    expect(steps).toContain('nvidia-latest')
    expect(out.mustNotOmit.join('\n')).toContain('nvidia-container-toolkit')
  })

  it('a Pascal card is pointed at nvidia-legacy, not nvidia', async () => {
    const { ctx } = hubWith([device('cpu')], {
      ...ultra,
      nvidia: { type: 'nvidia', name: 'NVIDIA GeForce GTX 1070', usable: false },
    })
    const out = await supportDiagnoseAccelerator(ctx, { nodeId: 'hub', expected: 'nvidia' })
    if (out.status !== 'ok') throw new Error('expected ok')
    const steps = out.fixSteps.join('\n')
    expect(steps).toContain('nvidia-legacy-latest')
    expect(steps).toMatch(/Pascal\/Maxwell/)
  })

  it('an older Intel iGPU is pointed at intel-legacy', async () => {
    const { ctx } = hubWith([device('cpu')], {
      ...ultra,
      gpu: { type: 'intel', name: 'Intel UHD Graphics 630' },
    })
    const out = await supportDiagnoseAccelerator(ctx, { nodeId: 'hub', expected: 'intel-igpu' })
    if (out.status !== 'ok') throw new Error('expected ok')
    expect(out.fixSteps.join('\n')).toContain('intel-legacy-latest')
  })

  it('reads NVIDIA from its own slot and says why it is not usable; gpu stays the iGPU', async () => {
    const { ctx } = hubWith([device('cpu'), device('openvino:gpu')], {
      ...ultra,
      nvidia: {
        type: 'nvidia',
        name: 'NVIDIA GeForce RTX 2060',
        usable: false,
        reason: 'no-cuda-execution-provider',
      },
    })
    const out = await supportDiagnoseAccelerator(ctx, {
      nodeId: 'hub',
      expected: 'nvidia',
    })
    if (out.status !== 'ok') throw new Error('expected ok')
    expect(out.verdict).toBe('misconfigured')
    expect(out.probe?.gpu).toBe('intel: Arc')
    expect(out.probe?.nvidia).toBe(
      'NVIDIA GeForce RTX 2060: present, not usable (no-cuda-execution-provider)',
    )
  })

  it('unsupported: the Neural Engine on a Linux node cannot exist there', async () => {
    const { ctx } = hubWith([device('cpu')])
    const out = await supportDiagnoseAccelerator(ctx, {
      nodeId: 'hub',
      expected: 'apple-ane',
    })
    if (out.status !== 'ok') throw new Error('expected ok')
    expect(out.verdict).toBe('unsupported')
    expect(out.summary).toContain('linux/x64')
  })

  it('unknown, never misconfigured, when the devices could not be read (D315)', async () => {
    const { ctx } = fakeHub({
      'platformProbe.getHardware': ultra,
      'pipelineOrchestrator.getNodeInferenceDevices': new Error('timed out'),
    })
    const out = await supportDiagnoseAccelerator(ctx, {
      nodeId: 'hub',
      expected: 'intel-npu',
    })
    if (out.status !== 'ok') throw new Error('expected ok')
    expect(out.verdict).toBe('unknown')
    expect(out.unavailable['devices']).toContain('timed out')
  })

  it('the pure verdict never reports absent when the probe read failed', () => {
    const out = diagnoseAccelerator({
      nodeId: 'hub',
      expected: 'intel-npu',
      hardware: { ok: false, reason: 'probe down' },
      devices: { ok: true, value: { reachable: true, devices: [] } },
    })
    expect(out.verdict).toBe('misconfigured')
    expect(out.summary).toContain('could not be read')
    expect(out.unavailable['hardware']).toBe('probe down')
  })
})

/** `modelId` is the catalog id; the verdict file is named after the model FILE (`dominevo-<id>`). */
const entry = (modelId: string, over: object = {}): object => ({
  model: `dominevo-${modelId}`,
  modelId,
  format: 'openvino',
  device: 'GPU',
  deviceKey: 'openvino:gpu',
  verdict: 'ok',
  crashCount: 0,
  lastCrashAtMs: null,
  detail: '',
  runtime: '2025.1.0|GPU_ARCH',
  staleReason: null,
  ...over,
})

const crashedEntry = (model: string, over: object = {}): object =>
  entry(model, {
    verdict: 'crashed',
    crashCount: 2,
    lastCrashAtMs: Date.UTC(2026, 11, 20, 10, 0, 0),
    detail: 'compiler died (SIGSEGV)',
    ...over,
  })

const verdictsOf = (
  entries: readonly object[],
  skipped: readonly object[] = [],
  notes: readonly string[] = [],
): object => ({
  status: 'read',
  entries,
  skipped,
  notes,
})

const skippedFile = (over: object = {}): object => ({
  file: 'broken.GPU.ovprobe.json',
  reason: 'the file is not valid JSON',
  deviceKey: 'openvino:gpu',
  model: 'broken',
  ...over,
})

function hubWithVerdicts(
  verdicts: unknown,
  devices: readonly object[] = [device('openvino:gpu')],
  hardware: object = {
    ...ultra,
    accelerators: [
      {
        deviceKey: 'openvino:gpu',
        fullDeviceName: null,
        executionUnits: null,
        clockMHz: null,
        gops: null,
        architecture: 'GPU_ARCH',
        npuName: null,
        tops: null,
        vendor: null,
        webgpuArchitecture: null,
        webgpuDevice: null,
        computeUnits: null,
      },
    ],
  },
) {
  return fakeHub({
    'platformProbe.getHardware': hardware,
    'pipelineOrchestrator.getNodeInferenceDevices': { reachable: true, devices },
    'pipelineRunner.getAcceleratorVerdicts': verdicts,
  })
}

describe('support_diagnose_accelerator: do models load on the device (#1484)', () => {
  const run = async (
    ctx: ReturnType<typeof fakeHub>['ctx'],
    expected: 'intel-igpu' | 'intel-npu' | 'coral-usb' = 'intel-igpu',
  ) => {
    const out = await supportDiagnoseAccelerator(ctx, { nodeId: 'hub', expected })
    if (out.status !== 'ok') throw new Error('expected ok')
    return out
  }

  it('models-crash: the device is offered and enabled but models crash on it; lists both sets', async () => {
    const { ctx, calls } = hubWithVerdicts(
      verdictsOf([crashedEntry('yolov9m'), crashedEntry('yolov9s'), entry('yolov9t')]),
    )
    const out = await run(ctx)
    expect(out.verdict).toBe('models-crash')
    expect(out.summary).toContain('yolov9m')
    expect(out.summary).toContain('yolov9t')
    expect(out.modelCheck).toMatchObject({
      status: 'recorded',
      loaded: ['yolov9t'],
      crashed: [
        { model: 'yolov9m', crashCount: 2, lastCrashAt: '2026-12-20T10:00:00.000Z' },
        { model: 'yolov9s', crashCount: 2 },
      ],
    })
    expect(calls.find((c) => c.path === 'pipelineRunner.getAcceleratorVerdicts')?.input).toEqual({
      nodeId: 'hub',
    })
  })

  it('a crash recorded for another device does not turn this device into models-crash', async () => {
    const { ctx } = hubWithVerdicts(
      verdictsOf([crashedEntry('yolov9m', { device: 'NPU', deviceKey: 'openvino:npu' })]),
    )
    const out = await run(ctx)
    expect(out.verdict).toBe('ok')
    expect(out.modelCheck).toMatchObject({ status: 'none-recorded' })
  })

  it('ok with no saved verdict says no model has been tried, and never claims models run', async () => {
    const { ctx } = hubWithVerdicts({ status: 'none-recorded' })
    const out = await run(ctx)
    expect(out.verdict).toBe('ok')
    expect(out.modelCheck).toMatchObject({ status: 'none-recorded' })
    expect(out.summary).toContain('No model has been tried')
    expect(out.summary).not.toMatch(/models? (loaded|run)\b(?! on it)/i)
  })

  it('ok with a failed verdict read says the check was not possible, with the reason', async () => {
    const { ctx } = hubWithVerdicts(new Error('pipeline runner timed out'))
    const out = await run(ctx)
    expect(out.verdict).toBe('ok')
    expect(out.modelCheck).toMatchObject({ status: 'unavailable' })
    expect(out.unavailable['modelVerdicts']).toContain('timed out')
    expect(out.summary).toContain('could not be checked')
  })

  it('an unreadable verdict folder is a reason, not "none recorded"', async () => {
    const { ctx } = hubWithVerdicts({
      status: 'unreadable',
      reason: 'the openvino verdict folder could not be read (EACCES)',
    })
    const out = await run(ctx)
    expect(out.modelCheck).toMatchObject({ status: 'unavailable' })
    expect(out.unavailable['modelVerdicts']).toContain('EACCES')
  })

  it('ok when every recorded model loaded: names them', async () => {
    const { ctx } = hubWithVerdicts(verdictsOf([entry('yolov9m'), entry('yolov9s')]))
    const out = await run(ctx)
    expect(out.verdict).toBe('ok')
    expect(out.modelCheck).toMatchObject({
      status: 'recorded',
      loaded: ['yolov9m', 'yolov9s'],
      crashed: [],
    })
  })

  it('a suspect verdict is only a note, never models-crash', async () => {
    const { ctx } = hubWithVerdicts(
      verdictsOf([entry('yolov9m', { verdict: 'suspect', crashCount: 1 }), entry('yolov9t')]),
    )
    const out = await run(ctx)
    expect(out.verdict).toBe('ok')
    expect(out.modelCheck).toMatchObject({
      status: 'recorded',
      suspect: ['yolov9m'],
      loaded: ['yolov9t'],
    })
  })

  it('a stale crashed verdict is history: listed as stale, not reported as a current crash', async () => {
    const { ctx } = hubWithVerdicts(
      verdictsOf([crashedEntry('yolov9m', { staleReason: 'runtime-changed' })]),
    )
    const out = await run(ctx)
    expect(out.verdict).toBe('ok')
    expect(out.modelCheck).toMatchObject({
      status: 'recorded',
      crashed: [],
      stale: [{ model: 'yolov9m', reason: 'runtime-changed' }],
    })
    expect(out.summary).not.toContain('crash on it')
  })

  it('models-crash does not outrank a device that is not usable at all', async () => {
    const { ctx } = hubWithVerdicts(verdictsOf([crashedEntry('yolov9m')]), [
      device('openvino:gpu', { available: false, presence: 'absent' }),
    ])
    const out = await run(ctx)
    expect(out.verdict).toBe('misconfigured')
  })

  it('a kind with no saved load verdict says so instead of implying models run', async () => {
    const { ctx } = hubWithVerdicts(verdictsOf([]), [device('edgetpu:usb')])
    const out = await run(ctx, 'coral-usb')
    expect(out.verdict).toBe('ok')
    expect(out.modelCheck).toMatchObject({ status: 'not-covered' })
    expect(out.summary).toContain('not that models run')
  })

  it('a model the catalog no longer lists is listed apart and never makes models-crash', async () => {
    const { ctx } = hubWithVerdicts(
      verdictsOf([
        crashedEntry('camstack-yolov9m-320-int8', {
          model: 'camstack-yolov9m-320-int8',
          modelId: null,
        }),
        entry('yolov9t'),
      ]),
    )
    const out = await run(ctx)
    expect(out.verdict).toBe('ok')
    expect(out.modelCheck).toMatchObject({
      status: 'recorded',
      loaded: ['yolov9t'],
      crashed: [],
      notInCatalog: ['camstack-yolov9m-320-int8'],
    })
    expect(out.summary).toContain('no longer in the catalog')
  })

  it('names the catalog id of a crashed model, not the verdict file name', async () => {
    const { ctx } = hubWithVerdicts(verdictsOf([crashedEntry('yolov9t-320-int8')]))
    const out = await run(ctx)
    expect(out.verdict).toBe('models-crash')
    expect(out.summary).toContain('yolov9t-320-int8')
    expect(out.summary).not.toContain('dominevo-yolov9t')
  })

  it('records that could not be read are counted, never read as outdated or as fine', async () => {
    const { ctx } = hubWithVerdicts(verdictsOf([], [skippedFile(), skippedFile({ file: 'b' })]))
    const out = await run(ctx)
    expect(out.verdict).toBe('ok')
    expect(out.modelCheck).toMatchObject({ status: 'unknown' })
    expect(out.summary).toContain('2 saved records could not be read')
    expect(out.summary).not.toMatch(/outdated|No model has been tried/)
  })

  it('a corrupt file named for the NPU does not touch the GPU check', async () => {
    const { ctx } = hubWithVerdicts(
      verdictsOf([entry('yolov9t')], [skippedFile({ deviceKey: 'openvino:npu' })]),
    )
    const out = await run(ctx)
    expect(out.modelCheck).toMatchObject({ status: 'recorded', loaded: ['yolov9t'] })
    expect(out.summary).not.toContain('could not be read')
  })

  it('a corrupt file whose name says nothing counts against every device, beside the readable ones', async () => {
    const { ctx } = hubWithVerdicts(
      verdictsOf([entry('yolov9t')], [skippedFile({ deviceKey: null, model: null })]),
    )
    const out = await run(ctx)
    expect(out.modelCheck).toMatchObject({ status: 'recorded', unreadable: 1 })
    expect(out.summary).toContain('1 saved record could not be read')
  })

  it('says the runtime could not be compared when the node says so', async () => {
    const { ctx } = hubWithVerdicts(
      verdictsOf([crashedEntry('yolov9t')], [], ['The runtime could not be compared.']),
    )
    const out = await run(ctx)
    expect(out.verdict).toBe('models-crash')
    expect(out.summary).toContain('runtime could not be compared')
  })

  it('a node whose runner has no such method keeps its verdict and says the model check could not run', async () => {
    const { ctx } = hubWithVerdicts(
      new Error('No procedure found on path "pipelineRunner.getAcceleratorVerdicts"'),
    )
    const out = await run(ctx)
    expect(out.verdict).toBe('ok')
    expect(out.modelCheck).toMatchObject({ status: 'unavailable' })
    expect(out.summary).toMatch(/older version|does not offer/)
    expect(out.summary).toContain('could not be checked')
    expect(out.summary).not.toContain('No model has been tried')
  })

  it('an unrelated "not found" error is reported as itself, not as an older version', async () => {
    const { ctx } = hubWithVerdicts(new Error('verdict folder not found on this disk'))
    const out = await run(ctx)
    expect(out.modelCheck).toMatchObject({ status: 'unavailable', olderRunner: false })
    expect(out.summary).toContain('verdict folder not found on this disk')
    expect(out.summary).not.toMatch(/older version/)
  })

  it('the signatures a missing method really produces are read as an older runner', async () => {
    for (const message of [
      'method "getAcceleratorVerdicts" not found on cap "pipeline-runner"',
      'Method "getAcceleratorVerdicts" not found on "pipeline-runner"',
      'Capability "pipeline-runner" has no method "getAcceleratorVerdicts"',
    ]) {
      const { ctx } = hubWithVerdicts(new Error(message))
      const out = await run(ctx)
      expect(out.modelCheck).toMatchObject({ status: 'unavailable', olderRunner: true })
    }
  })

  it('an older runner whose answer lacks modelId/notes is named as an older version to update', async () => {
    const { ctx } = hubWithVerdicts({
      status: 'read',
      entries: [{ model: 'yolov9t', verdict: 'ok' }],
      skipped: [],
    })
    const out = await run(ctx)
    expect(out.modelCheck).toMatchObject({ status: 'unavailable', olderRunner: true })
    expect(out.summary).toMatch(/older version/)
    expect(out.summary).toMatch(/update/i)
    expect(out.summary).not.toContain('unexpected answer')
  })

  it('carries the hub facts it already has and states what it does not expose', async () => {
    const { ctx } = hubWithVerdicts(verdictsOf([entry('yolov9t')]))
    const out = await run(ctx)
    expect(out.host).toMatchObject({
      cpuCores: 20,
      totalRamMb: 64000,
      availableRamMb: 30000,
      gpuArchitecture: 'GPU_ARCH',
      runtime: '2025.1.0|GPU_ARCH',
      kernel: null,
      driver: null,
    })
    expect(out.host.notReported['kernel']).toContain('does not expose')
    expect(out.host.notReported['driver']).toContain('does not expose')
  })

  it('a missing fact is null with a reason', async () => {
    const { ctx } = hubWithVerdicts({ status: 'none-recorded' }, [device('openvino:gpu')], {
      platform: 'linux',
      arch: 'x64',
      cpuModel: 'x',
      gpu: { type: 'intel', name: 'Arc' },
      npu: null,
    })
    const out = await run(ctx)
    expect(out.host.totalRamMb).toBeNull()
    expect(out.host.notReported['totalRamMb']).toBeDefined()
    expect(out.host.runtime).toBeNull()
    expect(out.host.notReported['runtime']).toBeDefined()
  })

  it('never puts a path, an address or the hub URL in the output', async () => {
    const { ctx } = hubWithVerdicts(verdictsOf([crashedEntry('yolov9m')]))
    const text = JSON.stringify(await run(ctx))
    expect(text).not.toMatch(/\/(usr|home|data|Users)\//)
    expect(text).not.toMatch(/\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3}/)
    expect(text).not.toContain('hub.example.test')
    expect(text).not.toContain('tok-should-never-appear')
  })
})

const catalog = (
  installed: readonly object[],
  available: readonly object[] = [],
): { readonly [path: string]: unknown } => ({
  'addons.list': installed.map((i) => ({ manifest: i })),
  'deviceManager.discoveryProviders': { providers: [] },
  'addons.searchAvailable': available,
})

const provider = (id: string, extra: object = {}): object => ({
  id,
  name: id,
  description: `${id} provider`,
  packageName: `@dominevo/addon-${id}`,
  packageVersion: '1.0.0',
  capabilities: ['device-provider'],
  ...extra,
})

const published = (name: string, keywords: readonly string[] = []): object => ({
  name,
  version: '2.0.0',
  description: `${name} cameras`,
  keywords,
  installed: false,
  capabilities: ['device-provider'],
})

describe('support_diagnose_camera', () => {
  it('answers no-session without a hub', async () => {
    expect(await supportDiagnoseCamera(noSessionContext(), { brand: 'Reolink' })).toMatchObject({
      status: 'no-session',
    })
  })

  it('use-provider: an installed brand provider matches', async () => {
    const { ctx } = fakeHub(catalog([provider('provider-reolink'), provider('provider-onvif')]))
    const out = await supportDiagnoseCamera(ctx, {
      brand: 'Reolink',
      model: 'RLC-810A',
    })
    expect(out).toMatchObject({
      verdict: 'use-provider',
      provider: { installed: true, addonId: 'provider-reolink' },
    })
  })

  it('use-provider with an install step when the matching provider is only published', async () => {
    const { ctx } = fakeHub(
      catalog(
        [provider('provider-onvif')],
        [published('@dominevo/addon-provider-hikvision', ['hikvision'])],
      ),
    )
    const out = await supportDiagnoseCamera(ctx, { brand: 'Hikvision' })
    if (out.status !== 'ok') throw new Error('expected ok')
    expect(out.verdict).toBe('use-provider')
    expect(out.steps.join('\n')).toContain('configure_addon_install')
  })

  it('generic-fallback: no brand provider but ONVIF / RTSP exist', async () => {
    const { ctx } = fakeHub(catalog([provider('provider-onvif'), provider('provider-rtsp')]))
    const out = await supportDiagnoseCamera(ctx, { brand: 'Zeta Optics' })
    if (out.status !== 'ok') throw new Error('expected ok')
    expect(out.verdict).toBe('generic-fallback')
    expect(out.genericProviders.map((p) => p.addonId)).toEqual(['provider-onvif', 'provider-rtsp'])
    expect(out.steps.join('\n')).toContain('ONVIF first')
  })

  it('unsupported: nothing matches and no generic provider is installed or published', async () => {
    const { ctx } = fakeHub(catalog([provider('provider-tuya')]))
    const out = await supportDiagnoseCamera(ctx, { brand: 'Zeta Optics' })
    if (out.status !== 'ok') throw new Error('expected ok')
    expect(out.verdict).toBe('unsupported')
    expect(out.steps.join('\n')).toContain('support_draft_issue')
  })

  it('an existing device already on the matching provider is not a provider-selection problem', async () => {
    const { ctx } = fakeHub({
      ...catalog([provider('provider-reolink')]),
      'deviceManager.getDevice': {
        id: 7,
        name: 'Porch',
        addonId: 'provider-reolink',
        online: false,
      },
    })
    const out = await supportDiagnoseCamera(ctx, {
      brand: 'Reolink',
      deviceId: 7,
    })
    if (out.status !== 'ok') throw new Error('expected ok')
    expect(out.device).toMatchObject({ deviceId: 7, online: false })
    expect(out.steps.join('\n')).toContain('not provider selection')
    expect(out.steps.join('\n')).toContain('offline')
  })

  it('unknown, never unsupported, when the provider list could not be read', () => {
    const out = diagnoseCamera({
      args: { brand: 'Reolink' },
      pools: { ok: false, reason: 'addons.list: hub error' },
      device: null,
    })
    expect(out.verdict).toBe('unknown')
    expect(out.unavailable['providers']).toContain('hub error')
  })
})
