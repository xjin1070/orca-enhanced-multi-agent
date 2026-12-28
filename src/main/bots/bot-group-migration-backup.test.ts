import { mkdtemp, writeFile, rm } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import {
  migrationBackupManifestDigest,
  readMigrationBackupManifest,
  verifyMigrationBackup,
  verifyMigrationBackupDirectory,
  verifyMigrationBackupForPlan
} from './bot-group-migration-backup'
it('verifies a backup manifest and rejects changed size, changed digest and path escape', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'orca-backup-check-'))
  try {
    const data = Buffer.from('snapshot data')
    await writeFile(join(dir, 'state.db'), data)
    const digest = createHash('sha256').update(data).digest('hex').toUpperCase()
    const manifest = [{ Relative: 'state.db', Bytes: data.length, SHA256: digest }]
    expect(await verifyMigrationBackup(dir, manifest)).toEqual({ files: 1, bytes: data.length })
    await writeFile(join(dir, 'state.db'), Buffer.from('changed data!'))
    await expect(verifyMigrationBackup(dir, manifest)).rejects.toThrow('SHA-256')
    await expect(verifyMigrationBackup(dir, [{ ...manifest[0], Bytes: 2 }])).rejects.toThrow('大小')
    await expect(
      verifyMigrationBackup(dir, [{ ...manifest[0], Relative: '../outside' }])
    ).rejects.toThrow('越出')
    await expect(readMigrationBackupManifest(join(dir, 'missing.json'))).rejects.toThrow()
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})
it('binds a migration plan to the exact manifest bytes and re-verifies a backup directory', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'orca-backup-plan-'))
  try {
    const data = Buffer.from('sealed snapshot')
    const manifestText = JSON.stringify([
      {
        Relative: 'state.db',
        Bytes: data.length,
        SHA256: createHash('sha256').update(data).digest('hex').toUpperCase()
      }
    ])
    await writeFile(join(dir, 'state.db'), data)
    await writeFile(join(dir, 'manifest.json'), manifestText)
    const digest = migrationBackupManifestDigest(Buffer.from(manifestText))
    expect(await verifyMigrationBackupDirectory(dir)).toEqual({
      files: 1,
      bytes: data.length,
      digest
    })
    expect(
      await verifyMigrationBackupForPlan({ backupPath: dir, backupDigest: digest })
    ).toMatchObject({ files: 1 })
    await expect(
      verifyMigrationBackupForPlan({ backupPath: dir, backupDigest: 'b'.repeat(64) })
    ).rejects.toThrow('迁移计划不一致')
    const changedManifest = manifestText.replace('state.db', 'renamed.db')
    await writeFile(join(dir, 'manifest.json'), changedManifest)
    await expect(
      verifyMigrationBackupForPlan({ backupPath: dir, backupDigest: digest })
    ).rejects.toThrow('迁移计划不一致')
    await writeFile(join(dir, 'manifest.json'), '')
    await expect(verifyMigrationBackupDirectory(dir)).rejects.toThrow('JSON')
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})
