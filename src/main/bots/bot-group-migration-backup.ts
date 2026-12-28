import { createHash } from 'node:crypto'
import { readFile, stat } from 'node:fs/promises'
import { join, resolve, sep } from 'node:path'

export type MigrationBackupEntry = { Relative: string; Bytes: number; SHA256: string }
export type MigrationBackupManifest = readonly MigrationBackupEntry[]

/** Lower-case SHA-256 of the manifest file's exact bytes. A plan pins this so an operator cannot swap in a newer backup unnoticed. */
export function migrationBackupManifestDigest(bytes: Uint8Array): string {
  return createHash('sha256').update(bytes).digest('hex')
}

/** Verifies an operator-made backup; read-only and rejects escaped paths, size changes, and digest changes. */
export async function verifyMigrationBackup(
  root: string,
  manifest: MigrationBackupManifest
): Promise<{ files: number; bytes: number }> {
  if (manifest.length === 0) {
    throw new Error('备份清单为空。')
  }
  const base = resolve(root)
  let bytes = 0
  for (const entry of manifest) {
    if (!entry.Relative || entry.Relative.includes('\0')) {
      throw new Error('备份条目的相对路径无效。')
    }
    const target = resolve(base, entry.Relative)
    if (target !== base && !target.startsWith(base + sep)) {
      throw new Error('备份条目越出备份目录。')
    }
    let info
    try {
      info = await stat(target)
    } catch {
      throw new Error(`备份文件缺失：${entry.Relative}`)
    }
    if (!info.isFile() || info.size !== entry.Bytes) {
      throw new Error(`备份文件大小不符：${entry.Relative}`)
    }
    const digest = createHash('sha256')
      .update(await readFile(target))
      .digest('hex')
      .toUpperCase()
    if (digest !== entry.SHA256.toUpperCase()) {
      throw new Error(`备份文件 SHA-256 不符：${entry.Relative}`)
    }
    bytes += info.size
  }
  return { files: manifest.length, bytes }
}

export function parseMigrationBackupManifest(raw: string | Uint8Array): MigrationBackupManifest {
  const text = (typeof raw === 'string' ? raw : Buffer.from(raw).toString('utf8')).replace(
    /^\uFEFF/,
    ''
  )
  let parsed: unknown
  try {
    parsed = JSON.parse(text)
  } catch {
    throw new Error('备份清单不是有效的 JSON。')
  }
  if (!Array.isArray(parsed)) {
    throw new Error('备份清单必须是数组。')
  }
  return parsed as MigrationBackupManifest
}

export async function readMigrationBackupManifest(path: string): Promise<MigrationBackupManifest> {
  return parseMigrationBackupManifest(await readFile(path))
}

export type VerifiedMigrationBackup = { files: number; bytes: number; digest: string }

async function readBackupManifest(root: string) {
  const trimmed = root.trim()
  if (!trimmed) {
    throw new Error('迁移前必须提供独立备份路径。')
  }
  const directory = resolve(trimmed)
  let raw: Buffer
  try {
    raw = await readFile(join(directory, 'manifest.json'))
  } catch {
    throw new Error(`备份目录缺少 manifest.json：${trimmed}`)
  }
  return { directory, raw, manifest: parseMigrationBackupManifest(raw) }
}

/** Reads `<root>/manifest.json`, verifies every listed file and returns the manifest digest a migration plan pins. */
export async function verifyMigrationBackupDirectory(
  root: string
): Promise<VerifiedMigrationBackup> {
  const { directory, raw, manifest } = await readBackupManifest(root)
  const verified = await verifyMigrationBackup(directory, manifest)
  return { ...verified, digest: migrationBackupManifestDigest(raw) }
}

/** Re-verifies the exact backup a plan was made from. Pinned manifest bytes are checked first, then every file. */
export async function verifyMigrationBackupForPlan(plan: {
  backupPath: string
  backupDigest: string
}): Promise<VerifiedMigrationBackup> {
  const { directory, raw, manifest } = await readBackupManifest(plan.backupPath)
  const digest = migrationBackupManifestDigest(raw)
  if (digest !== plan.backupDigest.trim().toLowerCase()) {
    throw new Error('备份清单 SHA-256 与迁移计划不一致；备份可能在生成计划后发生变化。')
  }
  const verified = await verifyMigrationBackup(directory, manifest)
  return { ...verified, digest }
}
