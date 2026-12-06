import fs from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  INTERFACE_SCALE,
  INTERFACE_SCALE_PROPERTY,
  INTERFACE_SIZE_STORAGE_KEY,
} from '@dominevo/ui-library'

const indexHtml = fs.readFileSync(path.resolve(__dirname, '../../../index.html'), 'utf-8')

describe('index.html interface-size boot script', () => {
  it('reads the same key and sets the same property the library uses', () => {
    expect(indexHtml).toContain(`localStorage.getItem('${INTERFACE_SIZE_STORAGE_KEY}')`)
    expect(indexHtml).toContain(`setProperty('${INTERFACE_SCALE_PROPERTY}'`)
  })

  it('mirrors the compact and large multipliers', () => {
    expect(indexHtml).toContain(`stored === 'compact' ? ${INTERFACE_SCALE.compact}`)
    expect(indexHtml).toContain(`stored === 'large' ? ${INTERFACE_SCALE.large}`)
  })
})
