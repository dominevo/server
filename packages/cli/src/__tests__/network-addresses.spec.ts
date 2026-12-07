import { describe, expect, it } from 'vitest'
import {
  AddressBookSchema,
  NETWORK_DOCS_URL,
  networkSet,
  readNetwork,
  type NetworkSetArgs,
} from '../mcp/network-addresses.js'
import { networkDoctor, networkDoctorResult } from '../mcp/network-doctor.js'
import { proposeComposeChanges } from '../mcp/setup-compose-proposal.js'
import { withWrites } from './configure-gate-ctx.js'
import { fakeHub } from './ops-fake-hub.js'

const row = (over: Record<string, unknown>): Record<string, unknown> => ({
  label: 'row',
  baseUrl: 'https://172.17.0.2:4443',
  kind: 'lan-ipv4',
  interfaceKind: 'docker',
  plausible: false,
  detected: true,
  custom: false,
  flags: [],
  inUse: [],
  eligible: ['appConnections', 'internal', 'publicEndpoint'],
  ...over,
})

const bridgeBook = {
  rows: [row({})],
  roles: {
    appConnections: { flagged: [], resolved: ['https://172.17.0.2:4443'], source: 'auto' },
    notificationTaps: { flagged: null, resolved: null, source: 'none' },
    internal: { flagged: null, resolved: 'https://172.17.0.2:4443', source: 'auto' },
    publicEndpoint: { flagged: null, resolved: null, source: 'none' },
  },
  appLinkHub: null,
}

const customBook = {
  ...bridgeBook,
  rows: [
    row({}),
    row({
      label: 'NAS',
      baseUrl: 'https://hub.example.test',
      kind: 'custom',
      interfaceKind: 'public',
      plausible: true,
      detected: false,
      custom: true,
      flags: ['publicEndpoint'],
    }),
  ],
}

const passkeys = {
  candidateRpId: 'hub.example.test',
  users: [
    { userId: 'u1', orphaned: 2, unknown: 1 },
    { userId: 'u2', orphaned: 1, unknown: 0 },
  ],
}

describe('configure_network (read)', () => {
  it('returns the whole palette, per-role flagged and resolved, names the docs, and flags a bridge-only hub', async () => {
    const { ctx } = fakeHub({ 'localNetwork.getAddresses': customBook })
    const out = JSON.stringify(await readNetwork(ctx, {}))
    expect(out).toContain('"internal"')
    expect(out).toContain('"notificationTaps"')
    expect(out).toContain(NETWORK_DOCS_URL)
    expect(out).toContain('"origin":"custom"')
    expect(out).toContain('"bridgeOnly":false')
    const bridge = await readNetwork(fakeHub({ 'localNetwork.getAddresses': bridgeBook }).ctx, {})
    expect(bridge).toMatchObject({ status: 'ok', bridgeOnly: true })
    expect(JSON.stringify(bridge)).toContain('when-the-hub-cannot-see-its-own-address')
  })

  it('counts the passkeys a public endpoint would strand, never credential data', async () => {
    const { ctx, calls } = fakeHub({
      'localNetwork.getAddresses': bridgeBook,
      'userPasskeys.previewRpIdChange': passkeys,
    })
    const out = await readNetwork(ctx, { previewPublicEndpoint: 'https://hub.example.test' })
    expect(out).toMatchObject({
      passkeyImpactOfPublicEndpoint: {
        status: 'read',
        candidateRpId: 'hub.example.test',
        usersAffected: 2,
        wouldStopWorking: 3,
        mayStopWorking: 1,
      },
    })
    expect(calls.find((c) => c.path === 'userPasskeys.previewRpIdChange')?.input).toEqual({
      publicEndpoint: 'https://hub.example.test',
    })
    expect(JSON.stringify(out)).not.toMatch(/credentialId/)
  })

  it('a failed passkey read is unknown, never zero', async () => {
    const { ctx } = fakeHub({
      'localNetwork.getAddresses': bridgeBook,
      'userPasskeys.previewRpIdChange': () => {
        throw new Error('boom')
      },
    })
    const out = await readNetwork(ctx, { previewPublicEndpoint: 'https://hub.example.test' })
    expect(out).toMatchObject({ passkeyImpactOfPublicEndpoint: { status: 'unknown' } })
  })
})

describe('configure_network_set', () => {
  const add: NetworkSetArgs = {
    action: 'add',
    baseUrl: 'https://hub.example.test/',
    label: 'NAS',
    roles: ['appConnections', 'publicEndpoint'],
  }

  it('previews with the passkey impact, writes nothing, then adds and flags after the token', async () => {
    const { ctx, calls } = fakeHub({
      'localNetwork.getAddresses': bridgeBook,
      'userPasskeys.previewRpIdChange': passkeys,
      'localNetwork.addCustomAddress': bridgeBook,
      'localNetwork.setAddressRole': bridgeBook,
    })
    const w = withWrites(ctx)
    const preview = await networkSet(w, add, undefined)
    if (preview.status !== 'dry-run') throw new Error(JSON.stringify(preview))
    expect(JSON.stringify(preview)).toContain('"wouldStopWorking":3')
    expect(JSON.stringify(preview)).toContain(NETWORK_DOCS_URL)
    expect(calls.some((c) => c.path.startsWith('localNetwork.add'))).toBe(false)
    await networkSet(w, add, preview.confirm_token)
    expect(calls.find((c) => c.path === 'localNetwork.addCustomAddress')?.input).toEqual({
      baseUrl: 'https://hub.example.test',
      label: 'NAS',
    })
    const flags = calls.filter((c) => c.path === 'localNetwork.setAddressRole').map((c) => c.input)
    expect(flags).toEqual([
      { role: 'appConnections', baseUrl: 'https://hub.example.test', enabled: true },
      { role: 'publicEndpoint', baseUrl: 'https://hub.example.test', enabled: true },
    ])
  })

  it('refuses a plain-http public endpoint, an unknown row and a non-custom removal', async () => {
    const { ctx } = fakeHub({ 'localNetwork.getAddresses': customBook })
    const w = withWrites(ctx)
    const http = await networkSet(
      w,
      { action: 'add', baseUrl: 'http://hub.example.test', label: 'x', roles: ['publicEndpoint'] },
      undefined,
    )
    expect(JSON.stringify(http)).toContain('acceptInsecureHttp')
    expect(JSON.stringify(http)).not.toContain('confirm_token')
    const missing = await networkSet(
      w,
      {
        action: 'set-role',
        baseUrl: 'https://nowhere.example.test',
        role: 'internal',
        enabled: true,
      },
      undefined,
    )
    expect(JSON.stringify(missing)).toContain('add it first')
    const detected = await networkSet(
      w,
      { action: 'remove', baseUrl: 'https://172.17.0.2:4443' },
      undefined,
    )
    expect(JSON.stringify(detected)).toContain('only custom addresses are removed')
  })

  it('returns a role to automatic with baseUrl null', async () => {
    const { ctx, calls } = fakeHub({
      'localNetwork.getAddresses': customBook,
      'localNetwork.setAddressRole': customBook,
    })
    const w = withWrites(ctx)
    const args: NetworkSetArgs = {
      action: 'set-role',
      baseUrl: null,
      role: 'internal',
      enabled: false,
    }
    const preview = await networkSet(w, args, undefined)
    if (preview.status !== 'dry-run') throw new Error(JSON.stringify(preview))
    await networkSet(w, args, preview.confirm_token)
    expect(calls.find((c) => c.path === 'localNetwork.setAddressRole')?.input).toEqual({
      role: 'internal',
      baseUrl: null,
      enabled: false,
    })
  })
})

const COMPOSE = [
  'services:',
  '  dominevo:',
  '    image: ghcr.io/dominevo/dominevo:intel-latest',
  '    container_name: dominevo',
  '    networks:',
  '      lan:',
  '        ipv4_address: 172.20.0.5',
  '    cap_drop:',
  '      - NET_RAW',
  '    volumes:',
  '      - /data:/data',
].join('\n')

describe('compose proposal', () => {
  it('adds network_mode host and the render node as a diff, and names what it will not delete', () => {
    const p = proposeComposeChanges(COMPOSE, { hostNetwork: true, renderNode: true })
    expect(p.diff).toContain('+    network_mode: host')
    expect(p.diff).toContain('+      - /dev/dri:/dev/dri')
    expect(p.diff).not.toMatch(/^-/m)
    expect(p.edits.join(' ')).toMatch(/networks:/)
    expect(p.edits.join(' ')).toMatch(/NET_RAW/)
    expect(p.edits.join(' ')).not.toMatch(/group_add/)
  })

  it('proposes json-file rotation, and turns a driver none into json-file', () => {
    const p = proposeComposeChanges(COMPOSE, {
      hostNetwork: false,
      renderNode: false,
      logRotation: true,
    })
    expect(p.diff).toContain('+      driver: json-file')
    expect(p.diff).toContain('+        max-size: "10m"')
    const none = [...COMPOSE.split('\n'), '    logging:', '      driver: none'].join('\n')
    const q = proposeComposeChanges(none, {
      hostNetwork: false,
      renderNode: false,
      logRotation: true,
    })
    expect(q.diff).toContain('-      driver: none')
    expect(q.diff).toContain('+      driver: json-file')
  })

  it('leaves a file that already has both unchanged', () => {
    const done = proposeComposeChanges(COMPOSE, { hostNetwork: true, renderNode: true })
    const applied = COMPOSE.split('\n')
    applied.splice(4, 0, '    network_mode: host', '    devices:', '      - /dev/dri:/dev/dri')
    const again = proposeComposeChanges(applied.join('\n'), { hostNetwork: true, renderNode: true })
    expect(done.changed).toBe(true)
    expect(again.changed).toBe(false)
  })

  it('without a file hands the snippet', () => {
    const p = proposeComposeChanges(undefined, { hostNetwork: true, renderNode: false })
    expect(p.snippet).toEqual(['    network_mode: host'])
    expect(p.diff).toBeNull()
  })
})

describe('configure_network_set: who loses a flag, and atomic add', () => {
  const held = {
    ...customBook,
    rows: [row({ flags: ['appConnections', 'internal'] }), ...customBook.rows.slice(1)],
  }

  it('names the holder a single-valued role moves away from, and every holder of a reset', async () => {
    const w = withWrites(fakeHub({ 'localNetwork.getAddresses': held }).ctx)
    const move = JSON.stringify(
      await networkSet(
        w,
        {
          action: 'set-role',
          baseUrl: 'https://hub.example.test',
          role: 'internal',
          enabled: true,
        },
        undefined,
      ),
    )
    expect(move).toContain('"losingTheFlag":["https://172.17.0.2:4443"]')
    const reset = JSON.stringify(
      await networkSet(
        w,
        { action: 'set-role', baseUrl: null, role: 'appConnections', enabled: true },
        undefined,
      ),
    )
    expect(reset).toContain('reset appConnections to automatic')
    expect(reset).toContain('"losingTheFlag":["https://172.17.0.2:4443"]')
  })

  it('removes the just-added address when a later flag fails, and says so', async () => {
    const { ctx, calls } = fakeHub({
      'localNetwork.getAddresses': bridgeBook,
      'userPasskeys.previewRpIdChange': passkeys,
      'localNetwork.addCustomAddress': bridgeBook,
      'localNetwork.removeCustomAddress': bridgeBook,
      'localNetwork.setAddressRole': (i: { role: string }): unknown => {
        if (i.role === 'publicEndpoint') throw new Error('refused')
        return bridgeBook
      },
    })
    const w = withWrites(ctx)
    const add: NetworkSetArgs = {
      action: 'add',
      baseUrl: 'https://hub.example.test',
      label: 'NAS',
      roles: ['appConnections', 'publicEndpoint'],
    }
    const preview = await networkSet(w, add, undefined)
    if (preview.status !== 'dry-run') throw new Error(JSON.stringify(preview))
    await expect(networkSet(w, add, preview.confirm_token)).rejects.toThrow(/removed again/)
    expect(calls.find((c) => c.path === 'localNetwork.removeCustomAddress')?.input).toEqual({
      baseUrl: 'https://hub.example.test',
    })
  })
})

describe('support_network_doctor', () => {
  const hw = { gpu: { type: 'intel', name: 'Intel UHD Graphics 630' } }
  const noGpuDevice = { reachable: true, devices: [{ key: 'cpu', available: true }] }

  it('finds a bridge-only hub, a GPU with no render node and discovery 0, and proposes one diff', () => {
    const out = networkDoctorResult(
      {
        addresses: { ok: true, value: AddressBookSchema.parse(bridgeBook) },
        hardware: { ok: true, value: hw },
        devices: { ok: true, value: noGpuDevice },
        discoveryFound: 0,
      },
      COMPOSE,
    )
    expect(out.findings.map((f) => `${f.id}:${f.state}`)).toEqual([
      'bridge-only-address:found',
      'gpu-without-render-node:found',
      'discovery-found-zero:found',
    ])
    expect(out.composeProposal?.diff).toContain('+    network_mode: host')
    expect(out.composeProposal?.note).toMatch(/never edits the host file/)
    expect(out.docs).toBe(NETWORK_DOCS_URL)
  })

  it.each([
    ['nvidia', { gpu: { type: 'nvidia', name: 'RTX 3060' } }, [{ key: 'cuda:0', available: true }]],
    ['apple', { gpu: { type: 'apple', name: 'Apple M2' } }, [{ key: 'coreml', available: true }]],
  ])('never judges a %s GPU by /dev/dri', (_n, hardware, devices) => {
    const out = networkDoctorResult(
      {
        addresses: { ok: true, value: AddressBookSchema.parse(customBook) },
        hardware: { ok: true, value: hardware },
        devices: { ok: true, value: { reachable: true, devices } },
        discoveryFound: 3,
      },
      COMPOSE,
    )
    expect(out.findings.find((f) => f.id === 'gpu-without-render-node')?.state).toBe('clear')
    expect(out.composeProposal).toBeNull()
  })

  it('an AMD GPU without onnx:webgpu is found; with it, clear; the image hint follows the Intel generation', () => {
    const run = (
      hardware: { gpu: { type: string; name: string } },
      key: string,
    ): ReturnType<typeof networkDoctorResult> =>
      networkDoctorResult(
        {
          addresses: { ok: true, value: AddressBookSchema.parse(customBook) },
          hardware: { ok: true, value: hardware },
          devices: { ok: true, value: { reachable: true, devices: [{ key, available: true }] } },
          discoveryFound: 3,
        },
        COMPOSE,
      )
    const amd = { gpu: { type: 'amd', name: 'Radeon 780M' } }
    const state = (o: ReturnType<typeof networkDoctorResult>): string | undefined =>
      o.findings.find((f) => f.id === 'gpu-without-render-node')?.state
    expect(state(run(amd, 'cpu'))).toBe('found')
    expect(state(run(amd, 'onnx:webgpu'))).toBe('clear')
    expect(run(hw, 'cpu').imageHint).toMatch(/intel-legacy-latest/)
    expect(
      run({ gpu: { type: 'intel', name: 'Intel Iris Xe Graphics' } }, 'cpu').imageHint,
    ).toMatch(/intel-latest/)
    expect(run({ gpu: { type: 'intel', name: 'Intel Graphics' } }, 'cpu').imageHint).toMatch(
      /not known/,
    )
  })

  it('a read that failed is unknown, not clear; a healthy hub proposes nothing', async () => {
    const down = networkDoctorResult(
      {
        addresses: { ok: false, reason: 'down' },
        hardware: { ok: false, reason: 'down' },
        devices: { ok: false, reason: 'down' },
        discoveryFound: undefined,
      },
      undefined,
    )
    expect(down.findings.every((f) => f.state === 'unknown')).toBe(true)
    expect(down.composeProposal).toBeNull()
    const { ctx } = fakeHub({
      'localNetwork.getAddresses': customBook,
      'platformProbe.getHardware': hw,
      'pipelineOrchestrator.getNodeInferenceDevices': {
        reachable: true,
        devices: [{ key: 'openvino:gpu', available: true }],
      },
    })
    const healthy = await networkDoctor(ctx, { discoveryFound: 3 })
    expect(healthy).toMatchObject({ composeProposal: null })
  })
})
