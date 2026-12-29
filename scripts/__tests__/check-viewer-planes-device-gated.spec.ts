import { describe, expect, it } from 'vitest'
import { z } from 'zod'
import {
  accessTable,
  hubProofFindings,
  hubWiring,
  judge,
  manyCameraFindings,
  planesIn,
  planesOfTree,
  RECORDED,
} from '../check-viewer-planes-device-gated'
import {
  judgeMethods,
  type MethodFacts,
  methodsOfTree,
  namesADevice,
} from '../lib/camera-row-methods'

const NONE = new Map<string, string>()
const found = (source: string, reviewed = {}, recorded = {}) =>
  judge(planesIn('addon-x/src/a.ts', source, NONE), reviewed, recorded)
const serve = (options: string) =>
  `await this.ctx.dataPlane?.serve({\n  prefix: 'p',\n  ${options},\n  handler: (req, res) => { res.end() },\n})\n`

describe('check-viewer-planes-device-gated', () => {
  it('flags a plane open to people that declares no gate', () => {
    expect(found(serve("access: 'viewer'"))).toEqual([
      expect.stringContaining('open to people without a deviceGate'),
    ])
    expect(found(serve("access: 'authenticated',\n  feature: 'x.y'"))).toHaveLength(1)
  })

  it('accepts a gated, a reviewed, a public and an admin plane', () => {
    expect(found(serve("access: 'viewer',\n  deviceGate: 'recording'"))).toEqual([])
    expect(found(serve("access: 'viewer'"), { 'addon-x/src/a.ts#p': 'why' })).toEqual([])
    expect(found(serve("access: 'public'"))).toEqual([])
    expect(found(serve("access: 'admin'"))).toEqual([])
    expect(found(serve("access: 'authenticated'"))).toEqual([])
  })

  it('does not take a commented gate for a declared one', () => {
    expect(found(serve("access: 'viewer',\n  // deviceGate: 'recording'"))).toHaveLength(1)
  })

  it('flags a level it cannot read', () => {
    expect(found(serve('access: level'))).toEqual([expect.stringContaining('not readable')])
  })

  it('flags recorded media under another gate, or under none on the reviewed list', () => {
    const recorded = { 'addon-x/src/a.ts#p': 'recording' }
    expect(
      found(serve("access: 'viewer',\n  deviceGate: 'live-media'"), {}, recorded),
    ).toHaveLength(1)
    expect(found(serve("access: 'viewer'"), { 'addon-x/src/a.ts#p': 'why' }, recorded)).toEqual([
      expect.stringContaining("must declare deviceGate 'recording'"),
    ])
  })

  it('flags a reviewed entry that is gated now, and one that names no plane', () => {
    expect(
      found(serve("access: 'viewer',\n  deviceGate: 'recording'"), {
        'addon-x/src/a.ts#p': 'why',
        'addon-x/src/a.ts#gone': 'why',
      }),
    ).toEqual([expect.stringContaining('gated now'), expect.stringContaining('no such plane')])
  })

  it('reads the levels of a table, and a helper that serves several of its planes', () => {
    const table = accessTable(
      "const T_REF = 't'\nexport const PIPELINE_ANALYTICS_PLANE_ACCESS = {\n  'a-b': 'viewer',\n  live: 'viewer',\n  [T_REF]: 'admin',\n} as const\n",
    )
    expect([...table]).toEqual([
      ['a-b', 'viewer'],
      ['live', 'viewer'],
      ['t', 'admin'],
    ])
    const helper =
      "const s = async (\n  prefix: 'live' | 'a-b',\n) =>\n  this.ctx.dataPlane?.serve({\n    prefix,\n    access: planeAccess(prefix),\n    handler,\n  })\n"
    expect(planesIn('f.ts', helper, table).map((p) => [p.key, p.access])).toEqual([
      ['f.ts#live', 'viewer'],
      ['f.ts#a-b', 'viewer'],
    ])
  })

  it('reads the planes whatever the receiver is called', () => {
    for (const receiver of ['plane', 'facility', 'deps.http', 'this.ctx.dataPlane!', 'io?']) {
      const source = `await ${receiver}.serve({ prefix: 'p', access: 'viewer', handler })\n`
      expect([receiver, found(source).length]).toEqual([receiver, 1])
    }
  })

  it('reads options kept in a variable, typed or not', () => {
    const source = (declaration: string) =>
      `${declaration} = {\n  prefix: 'p',\n  access: 'viewer',\n  handler,\n}\nawait x.serve(options)\n`
    for (const declaration of ['const options', 'const options: AddonDataPlaneServeOptions']) {
      expect(found(source(declaration))).toEqual([expect.stringContaining('without a deviceGate')])
    }
    const gated = source('const options').replace(
      'handler,',
      "handler,\n  deviceGate: 'recording',",
    )
    expect(found(gated)).toEqual([])
  })

  it('reads options spread from a constant, and what the call writes itself wins', () => {
    const constant = "const LIVE_PLANE = {\n  prefix: 'p',\n  access: 'viewer',\n} as const\n"
    expect(found(`${constant}await x.serve({ ...LIVE_PLANE, handler })\n`)).toHaveLength(1)
    expect(
      found(`${constant}await x.serve({ ...LIVE_PLANE, deviceGate: 'talk', handler })\n`),
    ).toEqual([])
    expect(
      found(`${constant}await x.serve({ ...LIVE_PLANE, access: 'admin', handler })\n`),
    ).toEqual([])
  })

  it('reads options a function returns', () => {
    const helper =
      "function opts() {\n  return {\n    prefix: 'p',\n    access: 'viewer',\n    handler,\n  }\n}\n"
    expect(found(`${helper}await x.serve(opts())\n`)).toEqual([
      expect.stringContaining('without a deviceGate'),
    ])
  })

  it('fails on a form it cannot read', () => {
    for (const source of [
      'await x.serve(options)\n',
      'await x.serve(optionsOf(camera))\n',
      'await x.serve(cond ? a : b)\n',
      "await x.proxy({ ...base, prefix: 'p', target })\n",
      'const { serve } = this.ctx.dataPlane\n',
      'const serve = this.ctx.dataPlane.serve\n',
      "await dataPlane['serve'](options)\n",
    ]) {
      const findings = found(source)
      expect([source, findings.length > 0]).toEqual([source, true])
      expect(findings.join()).toContain('not readable')
    }
  })

  it('takes no other serve for a plane', () => {
    for (const source of [
      'const cut = await source.serve()\n',
      'await deps.serve(instance, endpoint)\n',
      'void this.serve(message)\n',
      '// await x.serve(options)\n',
    ]) {
      expect(found(source)).toEqual([])
    }
  })

  it('wants the hub on the one data-plane server, with the judge handed to the proxy', () => {
    const main = 'const serve = createDataPlaneServer({})'
    const server = 'judgeAnswer = answerGateFor({})\n...(j ? { judgeAnswer } : {}),'
    expect(hubWiring(main, server)).toEqual([])
    expect(hubWiring(main, 'judgeAnswer = answerGateFor({})')).toHaveLength(1)
    expect(hubWiring('', server)).toHaveLength(1)
    expect(hubWiring(`${main}\nproxyToUpstream({})`, server)).toHaveLength(1)
  })

  it.each([
    ['serve-media-socket.ts', 'mediaReach: {', 'other: {'],
    ['media-connections.ts', 'createReachGate(caller.reach', 'createReachGate(everything'],
    ['media-session.ts', 'this.deps.gate.enter(request)', 'admitted(request)'],
    ['media-session.ts', '!this.deps.gate.mayPlay(open.deviceId, asks)', 'false'],
    ['addon-ws-upgrade.ts', 'await mediaConnections.admit(', 'admitAll('],
    ['main.ts', 'mediaConnections.review()', 'Promise.resolve()'],
    ['main.ts', '      mediaConnections,\n', ''],
    ['main.ts', 'void mediaConnections.review()', '// void mediaConnections.review()'],
    ['media-session.ts', "return refuse('not-found')", 'void 0'],
    ['media-session.ts', '...open, showing: shows', '...open'],
    ['addon-ws-upgrade.ts', 'if (drop === null) {', 'if (false) {'],
    ['addon-ws-upgrade.ts', 'connections.follow({', 'ignore({'],
    ['addon-ws-upgrade.ts', 'if (!admission.ok) {', 'if (false) {'],
    ['main.ts', '}, OPEN_MEDIA_REVIEW_MS)', '}, NEVER)'],
  ])('a socket of many cameras keeps its judgement: %s without "%s"', (name, line, instead) => {
    expect(
      manyCameraFindings((file, source) => {
        if (!file.endsWith(`/${name}`)) return source
        expect(source).toContain(line)
        return source.replace(line, instead)
      }),
    ).toHaveLength(1)
  })

  it('the sockets of many cameras are judged in the tree', () => {
    expect(manyCameraFindings()).toEqual([])
  })

  it.each([
    ['hub-proof.routes.ts', 'if (limited !== null) return limited', ''],
    ['hub-proof.routes.ts', 'if (via === null) return', 'if (false) return'],
    ['hub-proof.routes.ts', "if (verdict !== 'prove') return", 'if (false) return'],
    [
      'hub-proof.routes.ts',
      'const verdict = await verdictOn(origin, via)',
      "const verdict = 'prove'",
    ],
    ['hub-proof.routes.ts', "judgeHubProof(atHand, origin, via) === 'prove'", 'true'],
    ['hub-proof.routes.ts', ': judgeHubProof(fresh, origin, via)', ": 'prove'"],
    ['hub-proof.routes.ts', 'if (!ceiling.allowed) {', 'if (false) {'],
    [
      'hub-proof-judge.ts',
      "case 'unknown':\n      return UNTOLD",
      "case 'unknown':\n      return direct('lan')",
    ],
    ['hub-proof-judge.ts', 'if (places === null) return UNTOLD', ''],
    [
      'main.ts',
      'readPlaces: readHubPlaces,\n    network: authNetwork,',
      'readPlaces: readHubPlaces,',
    ],
    [
      'main.ts',
      "network: authNetwork,\n      logger: loggingService.createLogger('hub-proof')",
      "logger: loggingService.createLogger('hub-proof')",
    ],
  ])('a proof of the hub is signed after its judgement: %s without "%s"', (name, line, instead) => {
    expect(
      hubProofFindings((file, source) => {
        if (!file.endsWith(`/${name}`)) return source
        expect(source).toContain(line)
        return source.replace(line, instead)
      }),
    ).toHaveLength(1)
  })

  it('a proof of the hub is judged in the tree', () => {
    expect(hubProofFindings()).toEqual([])
  })

  it('the tree is clean, and every recorded-media plane is gated', () => {
    const planes = planesOfTree()
    expect(judge(planes)).toEqual([])
    const gates = new Map(planes.map((p) => [p.key, p.gate]))
    for (const [key, gate] of Object.entries(RECORDED))
      expect([key, gates.get(key)]).toEqual([key, gate])
  })
})

describe('the API methods whose rows belong to cameras', () => {
  const METHOD: MethodFacts = {
    path: 'x.list',
    rowCapability: false,
    answersDevices: true,
    namesDevice: false,
    mustNameDevices: false,
    cut: false,
    caller: false,
    callerReach: false,
  }

  it('flags a method that states nothing, and one whose answer cannot be read', () => {
    expect(judgeMethods([METHOD], {})).toEqual([expect.stringContaining('nothing states')])
    expect(judgeMethods([{ ...METHOD, answersDevices: null }], {})).toEqual([
      expect.stringContaining('cannot be read'),
    ])
  })

  it('accepts each way to state it, a method that answers no device, and a reviewed one', () => {
    for (const how of [
      { namesDevice: true },
      { mustNameDevices: true },
      { cut: true },
      { caller: true },
      { answersDevices: false },
    ]) {
      expect(judgeMethods([{ ...METHOD, ...how }], {})).toEqual([])
    }
    expect(judgeMethods([METHOD], { 'x.list': 'why' })).toEqual([])
  })

  it('wants the devices of the caller in a gallery or an export, whatever the method answers', () => {
    const row = { ...METHOD, rowCapability: true, answersDevices: false, caller: true }
    expect(judgeMethods([row], {})).toHaveLength(1)
    expect(judgeMethods([{ ...row, callerReach: true }], {})).toEqual([])
  })

  it('flags a reviewed entry that is judged now, and one that names no method', () => {
    expect(judgeMethods([{ ...METHOD, cut: true }], { 'x.list': 'why', 'x.gone': 'why' })).toEqual([
      expect.stringContaining('judged now'),
      expect.stringContaining('no such method'),
    ])
  })

  it('reads a device id in an answer, however deep', () => {
    expect(namesADevice(z.array(z.object({ row: z.object({ deviceId: z.number() }) })))).toBe(true)
    expect(namesADevice(z.object({ id: z.string() }))).toBe(false)
  })

  it('judges every read of the training review set as rows of cameras', () => {
    const rows = methodsOfTree().filter((m) => m.path.includes('Retrain') && m.rowCapability)
    expect(rows.filter((m) => m.callerReach).map((m) => m.path)).toEqual(
      expect.arrayContaining([
        'pipelineAnalytics.getRetrainFrameImage',
        'pipelineAnalytics.listRetrainStaging',
        'pipelineAnalytics.listRetrainCorpusPage',
        'pipelineAnalytics.listRetrainFrames',
        'pipelineAnalytics.listRetrainAnnotations',
        'pipelineAnalytics.listRetrainCollectionFrames',
      ]),
    )
    const image = rows.find((m) => m.path.endsWith('getRetrainFrameImage'))
    expect(image).toMatchObject({ answersDevices: false })
    expect(judgeMethods(rows.map((m) => ({ ...m, callerReach: false }))).join()).toContain(
      'getRetrainFrameImage: rows of cameras',
    )
  })

  it('the tree is clean', () => {
    const methods = methodsOfTree()
    expect(methods.length).toBeGreaterThan(400)
    expect(judgeMethods(methods)).toEqual([])
  })
})
