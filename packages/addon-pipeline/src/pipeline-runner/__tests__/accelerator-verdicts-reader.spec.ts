/**
 * The saved load verdicts of a node (D910, D926), read from the files the two
 * probes write. Real temp directories, the file shapes the Python probes
 * produce: a reader that parses a shape the probes never write proves nothing.
 */
import { mkdirSync, mkdtempSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { type VerdictLimits, readAcceleratorVerdicts } from '../accelerator-verdicts-reader.js'
import { catalogModelIdOfStem } from '../verdict-model-ids.js'

let dir = ''
const read = (limits?: VerdictLimits) =>
  readAcceleratorVerdicts(dir, {
    modelIdOf: catalogModelIdOfStem,
    ...(limits === undefined ? {} : { limits }),
  })
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'verdicts-'))
})
afterEach(() => {
  rmSync(dir, { recursive: true, force: true })
})

function writeModel(name: string): { readonly fingerprint: { [file: string]: [number, number] } } {
  const file = join(dir, name)
  writeFileSync(file, 'weights')
  const st = statSync(file, { bigint: true })
  return { fingerprint: { [name]: [Number(st.size), Number(st.mtimeNs)] } }
}

function writeOv(
  stem: string,
  device: string,
  record: { [field: string]: unknown },
  mtimeMs?: number,
): void {
  const cache = join(dir, '.ov-cache')
  mkdirSync(cache, { recursive: true })
  const file = join(cache, `${stem}.${device}.ovprobe.json`)
  writeFileSync(file, JSON.stringify(record))
  if (mtimeMs !== undefined) {
    const when = new Date(mtimeMs)
    utimesSync(file, when, when)
  }
}

const OV_ENV = '2025.1.0-1|GPU_ARCH_12'

function ovKey(
  model: { [file: string]: [number, number] },
  env = OV_ENV,
): { [k: string]: unknown } {
  return { version: 1, model, candidates: ['GPU'], compile: {}, env }
}

describe('readAcceleratorVerdicts', () => {
  it('reports none-recorded when no verdict folder exists', async () => {
    expect(await read()).toEqual({ status: 'none-recorded' })
  })

  it('reports none-recorded for an empty verdict folder', async () => {
    mkdirSync(join(dir, '.ov-cache'))
    expect(await read()).toEqual({ status: 'none-recorded' })
  })

  it('reads an OpenVINO ok verdict: model name, device key, runtime, no crashes', async () => {
    const { fingerprint } = writeModel('yolov9s.xml')
    writeOv('yolov9s', 'GPU', {
      key: ovKey(fingerprint),
      verdict: 'ok',
      detail: 'compiled',
      blobs: ['a.blob'],
    })
    const result = await read()
    expect(result).toEqual({
      status: 'read',
      skipped: [],
      notes: [],
      entries: [
        {
          model: 'yolov9s',
          modelId: null,
          format: 'openvino',
          device: 'GPU',
          deviceKey: 'openvino:gpu',
          verdict: 'ok',
          crashCount: 0,
          lastCrashAtMs: null,
          detail: 'compiled',
          runtime: OV_ENV,
          staleReason: null,
        },
      ],
    })
  })

  it('reads a confirmed crash: count, last crash time in ms, detail', async () => {
    const { fingerprint } = writeModel('yolov9m.xml')
    writeOv('yolov9m', 'GPU', {
      key: ovKey(fingerprint),
      verdict: 'crashed',
      detail: 'compiler died (SIGSEGV)',
      blobs: [],
      crashes: [
        { at: 1000, loadavg: [0.5, 0.4, 0.3], detail: 'first' },
        { at: 2000, loadavg: [0.1, 0.1, 0.1], detail: 'second' },
      ],
    })
    const result = await read()
    if (result.status !== 'read') throw new Error('expected read')
    expect(result.entries[0]).toMatchObject({
      verdict: 'crashed',
      crashCount: 2,
      lastCrashAtMs: 2_000_000,
      staleReason: null,
    })
  })

  it('reads one crash seen once as suspect, and an unconfirmed `crashed` file as suspect (the probes do)', async () => {
    const { fingerprint } = writeModel('a.xml')
    writeOv('a', 'GPU', {
      key: ovKey(fingerprint),
      verdict: 'crashed',
      detail: 'x',
      blobs: [],
      crashes: [
        { at: 1000, loadavg: null, detail: '1' },
        { at: 1100, loadavg: null, detail: '2' },
      ],
    })
    writeOv('b', 'GPU', { key: ovKey({}), verdict: 'crashed', detail: 'legacy v1 file', blobs: [] })
    const result = await read()
    if (result.status !== 'read') throw new Error('expected read')
    const byModel = Object.fromEntries(result.entries.map((e) => [e.model, e]))
    expect(byModel['a']).toMatchObject({ verdict: 'suspect', crashCount: 2 })
    expect(byModel['b']).toMatchObject({ verdict: 'suspect', crashCount: 1, lastCrashAtMs: null })
  })

  it('names a corrupt file as skipped with a reason, and still reads the others', async () => {
    const { fingerprint } = writeModel('good.xml')
    writeOv('good', 'NPU', { key: ovKey(fingerprint), verdict: 'ok', detail: '', blobs: [] })
    const cache = join(dir, '.ov-cache')
    writeFileSync(join(cache, 'broken.GPU.ovprobe.json'), '{not json')
    writeOv('odd', 'GPU', { key: 'nope', verdict: 'ok' })
    const result = await read()
    if (result.status !== 'read') throw new Error('expected read')
    expect(result.entries.map((e) => e.model)).toEqual(['good'])
    expect(result.skipped.map((s) => s.file).toSorted()).toEqual([
      'broken.GPU.ovprobe.json',
      'odd.GPU.ovprobe.json',
    ])
    for (const s of result.skipped) expect(s.reason.length).toBeGreaterThan(0)
    // The name of a corrupt file still says whose it is: that device, that model.
    expect(result.skipped.find((x) => x.file.startsWith('broken'))).toMatchObject({
      deviceKey: 'openvino:gpu',
      model: 'broken',
    })
  })

  it('is unreadable, with a reason and no path, when the folder cannot be listed', async () => {
    writeFileSync(join(dir, '.ov-cache'), 'a file where the folder should be')
    const result = await read()
    expect(result.status).toBe('unreadable')
    if (result.status !== 'unreadable') return
    expect(result.reason).toMatch(/ENOTDIR/)
    expect(result.reason).not.toContain(dir)
  })

  it('marks a verdict stale when the model file changed or is gone', async () => {
    const { fingerprint } = writeModel('changed.xml')
    writeOv('changed', 'GPU', {
      key: ovKey({ 'changed.xml': [fingerprint['changed.xml']![0] + 1, 1] }),
      verdict: 'crashed',
      detail: '',
      blobs: [],
      crashes: [
        { at: 1, loadavg: null, detail: '' },
        { at: 1000, loadavg: null, detail: '' },
      ],
    })
    writeOv('gone', 'GPU', {
      key: ovKey({ 'gone.xml': [3, 3] }),
      verdict: 'ok',
      detail: '',
      blobs: [],
    })
    const result = await read()
    if (result.status !== 'read') throw new Error('expected read')
    const byModel = Object.fromEntries(result.entries.map((e) => [e.model, e]))
    expect(byModel['changed']?.staleReason).toBe('model-changed')
    expect(byModel['gone']?.staleReason).toBe('model-missing')
  })

  it('marks a verdict stale when a newer verdict of the format was measured under another runtime', async () => {
    const a = writeModel('old.xml')
    const b = writeModel('new.xml')
    writeOv(
      'old',
      'GPU',
      { key: ovKey(a.fingerprint, 'OV-1|ARCH'), verdict: 'ok', detail: '', blobs: [] },
      1_000_000,
    )
    writeOv(
      'new',
      'GPU',
      { key: ovKey(b.fingerprint, 'OV-2|ARCH'), verdict: 'ok', detail: '', blobs: [] },
      2_000_000,
    )
    const result = await read()
    if (result.status !== 'read') throw new Error('expected read')
    const byModel = Object.fromEntries(result.entries.map((e) => [e.model, e]))
    expect(byModel['old']?.staleReason).toBe('runtime-changed')
    expect(byModel['new']?.staleReason).toBeNull()
  })

  it('reads a Core ML verdict from .coreml-cache, with the macOS build as its runtime', async () => {
    const cache = join(dir, '.coreml-cache')
    mkdirSync(cache)
    const pkg = join(dir, 'yolov9s.mlpackage')
    mkdirSync(pkg)
    writeFileSync(join(pkg, 'Manifest.json'), '{}')
    writeFileSync(join(pkg, 'model.bin'), '12345')
    const st = statSync(join(pkg, 'model.bin'), { bigint: true })
    writeFileSync(
      join(cache, 'yolov9s.ane.probe.json'),
      JSON.stringify({
        key: {
          version: 1,
          fingerprint: { kind: 'dir', files: 2, size: 7, mtimeNs: Number(st.mtimeNs) },
          device: 'ane',
          os: '15.2 Darwin Kernel',
        },
        verdict: 'crashed',
        detail: 'SIGABRT',
        crashes: [
          { at: 10, loadavg: null, detail: 'a' },
          { at: 700, loadavg: null, detail: 'b' },
        ],
      }),
    )
    const result = await read()
    if (result.status !== 'read') throw new Error('expected read')
    expect(result.entries).toEqual([
      {
        model: 'yolov9s',
        modelId: null,
        format: 'coreml',
        device: 'ane',
        deviceKey: 'coreml:ane',
        verdict: 'crashed',
        crashCount: 2,
        lastCrashAtMs: 700_000,
        detail: 'SIGABRT',
        runtime: '15.2 Darwin Kernel',
        staleReason: null,
      },
    ])
  })

  it('removes the models folder, absolute paths and addresses from the probe detail', async () => {
    const { fingerprint } = writeModel('p.xml')
    writeOv('p', 'GPU', {
      key: ovKey(fingerprint),
      verdict: 'ok',
      detail: `compiled ${join(dir, 'p.xml')} via /usr/lib/x/libfoo.so on 192.168.1.9 at C:\\Users\\a\\m.xml`,
      blobs: [],
    })
    const result = await read()
    if (result.status !== 'read') throw new Error('expected read')
    const detail = result.entries[0]?.detail ?? ''
    expect(detail).not.toContain(dir)
    expect(detail).not.toContain('/usr/lib')
    expect(detail).not.toContain('192.168')
    expect(detail).not.toContain('Users')
    expect(detail).toContain('compiled')
  })

  describe('the catalog id (#1484)', () => {
    it('carries the catalog id next to the file name, null for a file the catalog no longer lists', async () => {
      const a = writeModel('dominevo-yolov9t-320-int8.xml')
      const b = writeModel('camstack-yolov9m-320-int8.xml')
      writeOv('dominevo-yolov9t-320-int8', 'GPU', {
        key: ovKey(a.fingerprint),
        verdict: 'ok',
        detail: '',
        blobs: [],
      })
      writeOv('camstack-yolov9m-320-int8', 'GPU', {
        key: ovKey(b.fingerprint),
        verdict: 'ok',
        detail: '',
        blobs: [],
      })
      const result = await read()
      if (result.status !== 'read') throw new Error('expected read')
      const byFile = Object.fromEntries(result.entries.map((e) => [e.model, e.modelId]))
      expect(byFile).toEqual({
        'dominevo-yolov9t-320-int8': 'yolov9t-320-int8',
        'camstack-yolov9m-320-int8': null,
      })
    })
  })

  describe('what the answer leaves out says so', () => {
    it('reads at most `maxFiles` verdict files and says how many it left unread', async () => {
      for (const stem of ['a', 'b', 'c', 'd']) {
        const m = writeModel(`${stem}.xml`)
        writeOv(stem, 'GPU', { key: ovKey(m.fingerprint), verdict: 'ok', detail: '', blobs: [] })
      }
      const result = await read({ maxFiles: 2, maxFileBytes: 65_536 })
      if (result.status !== 'read') throw new Error('expected read')
      expect(result.entries).toHaveLength(2)
      expect(result.notes.join(' ')).toMatch(/2 more verdict files were not read/)
    })

    it('skips a file over the size bound with its reason, without reading it', async () => {
      const m = writeModel('big.xml')
      writeOv('big', 'GPU', {
        key: ovKey(m.fingerprint),
        verdict: 'ok',
        detail: 'x'.repeat(5000),
        blobs: [],
      })
      const result = await read({ maxFiles: 100, maxFileBytes: 1000 })
      if (result.status !== 'read') throw new Error('expected read')
      expect(result.entries).toEqual([])
      expect(result.skipped[0]?.reason).toMatch(/larger than 1000 bytes/)
      expect(result.skipped[0]).toMatchObject({ deviceKey: 'openvino:gpu', model: 'big' })
    })

    it('fingerprints one Core ML package once, however many verdict files name it', async () => {
      const cache = join(dir, '.coreml-cache')
      mkdirSync(cache)
      const pkg = join(dir, 'm.mlpackage')
      mkdirSync(pkg)
      writeFileSync(join(pkg, 'model.bin'), '12345')
      const st = statSync(join(pkg, 'model.bin'), { bigint: true })
      for (const device of ['ane', 'gpu', 'cpu']) {
        writeFileSync(
          join(cache, `m.${device}.probe.json`),
          JSON.stringify({
            key: {
              version: 1,
              fingerprint: { kind: 'dir', files: 1, size: 5, mtimeNs: Number(st.mtimeNs) },
              device,
              os: '15.2',
            },
            verdict: 'ok',
            detail: '',
          }),
        )
      }
      const counter = { calls: 0 }
      const result = await readAcceleratorVerdicts(dir, {
        modelIdOf: catalogModelIdOfStem,
        onFingerprint: () => {
          counter.calls += 1
        },
      })
      if (result.status !== 'read') throw new Error('expected read')
      expect(result.entries).toHaveLength(3)
      expect(counter.calls).toBe(1)
    })
  })

  describe('the runtime a verdict is compared to', () => {
    it('keeps a crash current when the newest file has an env without its GPU part', async () => {
      const a = writeModel('crashy.xml')
      const b = writeModel('newest.xml')
      writeOv(
        'crashy',
        'GPU',
        {
          key: ovKey(a.fingerprint, 'OV-1|ARCH'),
          verdict: 'crashed',
          detail: '',
          blobs: [],
          crashes: [
            { at: 1, loadavg: null, detail: '' },
            { at: 1000, loadavg: null, detail: '' },
          ],
        },
        1_000_000,
      )
      // The GPU property read failed in the newest file: only the version is there.
      writeOv(
        'newest',
        'GPU',
        { key: ovKey(b.fingerprint, 'OV-1'), verdict: 'ok', detail: '', blobs: [] },
        2_000_000,
      )
      const result = await read()
      if (result.status !== 'read') throw new Error('expected read')
      const crashy = result.entries.find((e) => e.model === 'crashy')
      expect(crashy?.staleReason).toBeNull()
      expect(crashy?.verdict).toBe('crashed')
      expect(result.notes.join(' ')).toMatch(/runtime could not be compared/)
    })

    it('still marks runtime-changed when both sides carry a complete env', async () => {
      const a = writeModel('old.xml')
      const b = writeModel('new.xml')
      writeOv('old', 'GPU', { key: ovKey(a.fingerprint, 'OV-1|A'), verdict: 'ok' }, 1_000_000)
      writeOv('new', 'GPU', { key: ovKey(b.fingerprint, 'OV-2|A'), verdict: 'ok' }, 2_000_000)
      const result = await read()
      if (result.status !== 'read') throw new Error('expected read')
      expect(result.entries.find((e) => e.model === 'old')?.staleReason).toBe('runtime-changed')
      expect(result.notes).toEqual([])
    })
  })

  describe('scrubbing the probe detail', () => {
    const cases: readonly {
      readonly name: string
      readonly text: string
      readonly gone: RegExp
    }[] = [
      { name: 'an IPv6 address', text: 'peer fe80::1ff:fe23:4567:890a failed', gone: /fe80/ },
      {
        name: 'a full IPv6 address',
        text: 'peer 2001:db8:85a3:0:0:8a2e:370:7334 failed',
        gone: /2001:db8/,
      },
      {
        name: 'a Windows path with spaces',
        text: 'opened C:\\Program Files\\Some App\\m.xml now',
        gone: /Program Files|Some App/,
      },
      {
        name: 'a UNC path',
        text: 'opened \\\\fileserver\\share\\models\\m.xml now',
        gone: /fileserver|share/,
      },
      {
        name: 'a single-segment absolute path',
        text: 'opened /secretname now',
        gone: /secretname/,
      },
      {
        name: 'a path with spaces',
        text: 'opened /Users/Some One/My Models/m.xml now',
        gone: /Some One|My Models/,
      },
    ]
    for (const c of cases) {
      it(`removes ${c.name}`, async () => {
        const m = writeModel('p.xml')
        writeOv('p', 'GPU', { key: ovKey(m.fingerprint), verdict: 'ok', detail: c.text, blobs: [] })
        const result = await read()
        if (result.status !== 'read') throw new Error('expected read')
        const detail = result.entries[0]?.detail ?? ''
        expect(detail).not.toMatch(c.gone)
        expect(detail).toMatch(/^(opened|peer)/)
      })
    }

    it('removes the host name in any case', async () => {
      const { hostname } = await import('node:os')
      const host = hostname()
      const m = writeModel('p.xml')
      writeOv('p', 'GPU', {
        key: ovKey(m.fingerprint),
        verdict: 'ok',
        detail: `crash on ${host.toUpperCase()} and ${host.toLowerCase()}`,
        blobs: [],
      })
      const result = await read()
      if (result.status !== 'read') throw new Error('expected read')
      expect(result.entries[0]?.detail.toLowerCase()).not.toContain(host.toLowerCase())
    })
  })
})
