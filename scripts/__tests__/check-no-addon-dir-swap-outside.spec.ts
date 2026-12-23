import { describe, expect, it } from 'vitest'
import { findAddonDirViolations } from '../check-no-addon-dir-swap-outside.js'

const ELSEWHERE = 'packages/system/src/kernel/some-service.ts'

describe('check-no-addon-dir-swap-outside', () => {
  it('refuses a rename of the live folder', () => {
    expect(findAddonDirViolations('fs.renameSync(addonDir, backupDir)', ELSEWHERE)).toHaveLength(1)
    expect(
      findAddonDirViolations('await fs.promises.rename(stagedDir, targetDir)', ELSEWHERE),
    ).toHaveLength(1)
  })
  it('refuses removing the live folder, by identifier or by path', () => {
    expect(
      findAddonDirViolations('fs.rmSync(addonDir, { recursive: true })', ELSEWHERE),
    ).toHaveLength(1)
    expect(
      findAddonDirViolations(
        'fs.rmSync(path.join(this.addonsDir, pkg), { force: true })',
        ELSEWHERE,
      ),
    ).toHaveLength(1)
  })
  it('lets a file inside the folder and a temp dir go', () => {
    expect(
      findAddonDirViolations(
        "fs.rmSync(path.join(addonDir, 'node_modules', n), { force: true })",
        ELSEWHERE,
      ),
    ).toEqual([])
    expect(findAddonDirViolations('fs.rmSync(tmpDir, { recursive: true })', ELSEWHERE)).toEqual([])
  })
  it('exempts the swap itself and the named files', () => {
    const call = 'fs.renameSync(liveDir, asideDir)'
    expect(findAddonDirViolations(call, 'packages/system/src/kernel/addon-dir-swap.ts')).toEqual([])
    expect(
      findAddonDirViolations(
        'fs.rmSync(addonDir, {})',
        'packages/system/src/kernel/addon-installer.ts',
      ),
    ).toEqual([])
  })
})
