import { readFileSync } from 'node:fs'
import { describe, it, expect } from 'vitest'
import { modelConvertCapability } from '../src/capabilities/model-convert.cap.js'

describe('model-convert cap', () => {
  it('is a singleton system cap with a convert mutation', () => {
    expect(modelConvertCapability.name).toBe('model-convert')
    expect(modelConvertCapability.scope).toBe('system')
    expect(modelConvertCapability.mode).toBe('singleton')
    expect(modelConvertCapability.methods.convert.kind).toBe('mutation')
  })

  it('validates convert input', () => {
    const input = modelConvertCapability.methods.convert.input.parse({
      sourceUrl: 'https://example.com/m.onnx',
      metadata: {
        id: 'm',
        name: 'M',
        labels: [{ id: '0', name: 'a' }],
        inputSize: { width: 640, height: 640 },
        outputFormat: 'yolo',
      },
      targets: [{ format: 'openvino', precisions: ['fp16'] }],
    })
    expect(input.sourceUrl).toContain('.onnx')
  })

  // The barrel pulls in every capability: importing it cold costs tens of
  // seconds under load, so its source is checked instead. The cap module itself
  // is imported above, so the only claim left is that the barrel re-exports it.
  it('is exported from the capabilities barrel', () => {
    const source = readFileSync(new URL('../src/capabilities/index.ts', import.meta.url), 'utf8')
    const valueExports = [
      ...source.matchAll(/^export \{([^}]*)\} from '\.\/model-convert\.cap\.js'/gm),
    ]
    const names = valueExports.flatMap((m) => (m[1] ?? '').split(',').map((n) => n.trim()))
    expect(names).toContain('modelConvertCapability')
  })
})
