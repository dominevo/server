import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { COPIES_DIR, copyProblems, SOURCES } from '../check-family-icon-copies'

const made: string[] = []
afterEach(() => {
  for (const dir of made.splice(0)) rmSync(dir, { recursive: true, force: true })
})

/** A checkout where every copy equals its original, then `change` is applied. */
function checkout(change: (write: (file: string, text: string) => void) => void): string {
  const root = mkdtempSync(path.join(tmpdir(), 'family-icons-'))
  made.push(root)
  const write = (file: string, text: string): void => {
    mkdirSync(path.dirname(path.join(root, file)), { recursive: true })
    writeFileSync(path.join(root, file), text)
  }
  for (const [id, original] of Object.entries(SOURCES)) {
    write(original, id)
    write(`${COPIES_DIR}/${id}.svg`, id)
  }
  change(write)
  return root
}

const ids = Object.keys(SOURCES)

describe('check-family-icon-copies', () => {
  it('is quiet when every copy equals its original', () => {
    expect(
      copyProblems(
        checkout(() => undefined),
        ids,
      ),
    ).toEqual([])
  })

  it('names the copy to refresh when an app changes its icon', () => {
    const root = checkout((write) => write(SOURCES['cameras'] ?? '', 'redrawn'))
    expect(copyProblems(root, ids)).toEqual([
      expect.stringMatching(/icons\/cameras\.svg differs from .*viewer\/app-icon\.svg/),
    ])
  })

  it('reports an original that moved, a copy nobody lists, and a listed icon with no original', () => {
    const root = checkout((write) => write(`${COPIES_DIR}/old.svg`, 'x'))
    rmSync(path.join(root, SOURCES['chat'] ?? ''))
    expect(copyProblems(root, [...ids, 'new'])).toEqual([
      expect.stringMatching(/chat-icon\.svg is missing/),
      expect.stringMatching(/new: no original/),
      expect.stringMatching(/old\.svg is not in FAMILY_ICONS/),
    ])
  })
})
