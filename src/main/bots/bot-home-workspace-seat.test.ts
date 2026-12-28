import { mkdtemp, mkdir, writeFile, stat, readdir, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it, vi } from 'vitest'
import { removeBotGroupSeatHome } from './workspaces/bot-home-workspace'
import { localBotHomeFilesystem } from './workspaces/bot-home'

it('removes an owned seat folder and workspace after containment and leaves ordinary bot homes alone', async () => {
  const root = await mkdtemp(join(tmpdir(), 'orca-seat-home-'))
  try {
    const folder = 'group-seat-12345678-ds'
    const path = join(root, folder)
    await mkdir(path)
    await writeFile(join(path, 'MEMORY.md'), '# Memory\n- private fact\n')
    const deleteFolderWorkspace = vi.fn(async () => {})
    const runtime = {
      deleteFolderWorkspace,
      botHomeDeps: { botsRoot: () => root, filesystem: localBotHomeFilesystem }
    }
    await removeBotGroupSeatHome(runtime, { folder, folderWorkspaceId: 'ws-seat' })
    expect(deleteFolderWorkspace).toHaveBeenCalledWith('ws-seat', { allowBotHome: true })
    await expect(stat(path)).rejects.toMatchObject({ code: 'ENOENT' })
    const ordinary = join(root, 'dsbot')
    await mkdir(ordinary)
    await writeFile(join(ordinary, 'bot.json'), '{}')
    const deleteAgain = vi.fn(async () => {})
    await removeBotGroupSeatHome(
      {
        deleteFolderWorkspace: deleteAgain,
        botHomeDeps: { botsRoot: () => root, filesystem: localBotHomeFilesystem }
      },
      { folder: 'dsbot', folderWorkspaceId: 'ws-bot' }
    )
    expect(await readdir(ordinary)).toEqual(['bot.json'])
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})
