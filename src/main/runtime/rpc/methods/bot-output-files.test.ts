import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { verifyBotOutputFiles } from './bot-output-files'

const roots: string[] = []
afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true })
})

describe('verifyBotOutputFiles', () => {
  it('resolves relative filenames using real tool-path directories and drops nonexistent or non-file cards', () => {
    const root = mkdtempSync(join(tmpdir(), 'orca-output-verify-'))
    roots.push(root)
    const botHome = join(root, 'orca', 'bots', 'dsbot')
    const desktop = join(root, 'project', '桌面端客户端')
    const android = join(root, 'project', 'Android客户端')
    mkdirSync(botHome, { recursive: true })
    mkdirSync(desktop, { recursive: true })
    mkdirSync(android, { recursive: true })
    const installer = join(desktop, 'T10GastricPlatform_1.4.0_x64-setup.exe')
    const apk = join(android, 't10-platform-1.4.0.apk')
    const releases = join(desktop, 'releases.json')
    writeFileSync(installer, 'installer')
    writeFileSync(apk, 'apk')
    writeFileSync(releases, '{}')
    const result = verifyBotOutputFiles({
      candidates: [
        'T10GastricPlatform_1.4.0_x64-setup.exe',
        't10-platform-1.4.0.apk',
        'releases.json',
        'not-exist.exe',
        installer,
        desktop
      ],
      baseDirectories: [botHome],
      hints: [
        `cd ${desktop} && npm run build`,
        `Get-ChildItem "${android}"`,
        `verify ${installer} --sign`
      ]
    })
    expect(result.map((file) => file.resolvedPath)).toEqual([
      installer,
      apk,
      releases,
      null,
      installer,
      null
    ])
    expect(result.map((file) => file.isFile)).toEqual([true, true, true, false, true, false])
    expect(result[0]?.size).toBe(9)
    expect(result[3]).toMatchObject({ requested: 'not-exist.exe', exists: false, isFile: false })
  })
})
