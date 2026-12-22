/**
 * The saved load verdicts of a node (D910, D926), read from the files the two
 * probes write. Real temp directories, the file shapes the Python probes
 * produce: a reader that parses a shape the probes never write proves nothing.
 */
import { mkdirSync, mkdtempSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { readAcceleratorVerdicts } from '../accelerator-verdicts-reader.js'

let dir = ''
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
    expect(await readAcceleratorVerdicts(dir)).toEqual({ status: 'none-recorded' })
  })

  it('reports none-recorded for an empty verdict folder', async () => {
    mkdirSync(join(dir, '.ov-cache'))
    expect(await readAcceleratorVerdicts(dir)).toEqual({ status: 'none-recorded' })
  })

  it('reads an OpenVINO ok verdict: model name, device key, runtime, no crashes', async () => {
    const { fingerprint } = writeModel('yolov9s.xml')
    writeOv('yolov9s', 'GPU', {
      key: ovKey(fingerprint),
      verdict: 'ok',
      detail: 'compiled',
      blobs: ['a.blob'],
    })
    const result = await readAcceleratorVerdicts(dir)
    expect(result).toEqual({
      status: 'read',
      skipped: [],
      entries: [
        {
          model: 'yolov9s',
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
    const result = await readAcceleratorVerdicts(dir)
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
    const result = await readAcceleratorVerdicts(dir)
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
    const result = await readAcceleratorVerdicts(dir)
    if (result.status !== 'read') throw new Error('expected read')
    expect(result.entries.map((e) => e.model)).toEqual(['good'])
    expect(result.skipped.map((s) => s.file).toSorted()).toEqual([
      'broken.GPU.ovprobe.json',
      'odd.GPU.ovprobe.json',
    ])
    for (const s of result.skipped) expect(s.reason.length).toBeGreaterThan(0)
  })

  it('is unreadable, with a reason and no path, when the folder cannot be listed', async () => {
    writeFileSync(join(dir, '.ov-cache'), 'a file where the folder should be')
    const result = await readAcceleratorVerdicts(dir)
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
    const result = await readAcceleratorVerdicts(dir)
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
    const result = await readAcceleratorVerdicts(dir)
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
    const result = await readAcceleratorVerdicts(dir)
    if (result.status !== 'read') throw new Error('expected read')
    expect(result.entries).toEqual([
      {
        model: 'yolov9s',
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
    const result = await readAcceleratorVerdicts(dir)
    if (result.status !== 'read') throw new Error('expected read')
    const detail = result.entries[0]?.detail ?? ''
    expect(detail).not.toContain(dir)
    expect(detail).not.toContain('/usr/lib')
    expect(detail).not.toContain('192.168')
    expect(detail).not.toContain('Users')
    expect(detail).toContain('compiled')
  })
})
