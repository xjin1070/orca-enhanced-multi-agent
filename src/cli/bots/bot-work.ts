import { readFileSync, statSync } from 'node:fs'
import { resolve } from 'node:path'
import { formatBotWorkList, type BotWorkListResult } from '../../shared/bots/work/bot-work-list'
import { parseExecutionHostId } from '../../shared/execution-host/execution-host'
import type { CommandHandler } from '../dispatch/dispatch'
import {
  getOptionalNonNegativeIntegerFlag,
  getOptionalStringFlag,
  getPresentNonBlankRepeatedStringFlag,
  getPresentStringFlag
} from '../arguments/flags'
import type { RuntimeClient } from '../runtime/client'
import {
  annotateOmittedHostScope,
  formatOmittedHosts,
  type ListingHostScopeWithSelectors
} from '../hosts/omitted-host-scope-selectors'
import { WORKTREE_PS_SINCE_READ_LIMIT } from '../workspaces/worktree-ps-recent'
import { readWorktreePsAcrossServers } from '../workspaces/worktree-ps-fleet'
import { agentStateWords, worktreePsOpenAgent } from '../workspaces/worktree-ps-format'
import { printResult } from '../output/command-result-output'
import { callerChat } from '../automations/automation-caller-chat'
import { callBots, findBot } from './bot'

type WorkspacesUnder = Pick<BotWorkListResult, 'workspaces'> & {
  /** The computers those workspaces were read from, and the ones that didn't answer. */
  hostScope?: ListingHostScopeWithSelectors
}

/** The workspaces `worktree ps` shows under the bot: its workers' and the ones handed to it. */
async function workspacesUnder(client: RuntimeClient, botName: string): Promise<WorkspacesUnder> {
  const ps = await readWorktreePsAcrossServers(client, { limit: WORKTREE_PS_SINCE_READ_LIMIT })
    .then(async (read) => {
      await annotateOmittedHostScope(read.result, client.environmentSelector)
      return read
    })
    .catch(() => null)
  if (!ps) {
    return {}
  }
  const workspaces = ps.result.worktrees
    .filter((row) => row.bot === botName && !row.botHome)
    .map((row) => {
      const agent = worktreePsOpenAgent(row)
      return {
        id: row.worktreeId,
        name: row.displayName,
        agent: agent ? `agent ${agentStateWords(agent.state)}` : null
      }
    })
  return { workspaces, ...(ps.result.hostScope ? { hostScope: ps.result.hostScope } : {}) }
}

/** Names the paired servers whose workspaces are missing from the list; null when none are. */
function missingServersLine(scope: ListingHostScopeWithSelectors | undefined): string | null {
  const servers = (scope?.omittedHostIds ?? []).filter(
    (hostId) => parseExecutionHostId(hostId)?.kind === 'runtime'
  )
  return servers.length === 0
    ? null
    : `Not covered: ${formatOmittedHosts(servers, scope?.omittedHostSelectors)}. Workspaces under you there are not listed; \`worktree ps\` with that --environment shows them.`
}

export const BOT_WORK_HANDLERS: Record<string, CommandHandler> = {
  'bot work list': async ({ flags, client, json }) => {
    const selector = getPresentStringFlag(flags, 'bot')
    const botId = selector ? (await findBot(client, selector)).id : undefined
    const result = await callBots<BotWorkListResult>(client, 'bots.work.list', {
      ...callerChat(),
      ...(botId ? { botId } : {})
    })
    const under = await workspacesUnder(client, result.result.botName)
    printResult({ ...result, result: { ...result.result, ...under } }, json, (value) => {
      const missing = missingServersLine(value.hostScope)
      return `${formatBotWorkList(value, Date.now())}${missing ? `\n\n${missing}` : ''}`
    })
  },
  'bot tasks': async ({ client, json }) => {
    const result = await callBots<{
      botName: string
      groupId: string
      tasks: {
        id: string
        revision: number
        title: string
        status: string
        progress: number
        description: string
        parentTaskId: string | null
        assigneeBotId: string | null
      }[]
    }>(client, 'bots.tasks.list', callerChat())
    printResult(result, json, (value) =>
      [
        `本群任务池 · ${value.botName} · ${value.tasks.length} 项`,
        ...value.tasks.map(
          (task) =>
            `${task.id}  r${task.revision}  [${task.status}] ${task.progress}%  ${task.title}${task.assigneeBotId ? `  @${task.assigneeBotId}` : '  待认领'}${task.parentTaskId ? `  parent=${task.parentTaskId}` : ''}`
        )
      ].join('\n')
    )
  },
  'bot task create': async ({ client, json, flags }) => {
    const parent = getPresentStringFlag(flags, 'parent')
    const title = (getPresentStringFlag(flags, 'title') ?? '').trim()
    if (!title) throw new Error('Pass a non-empty --title for the subtask.')
    const description = getOptionalStringFlag(flags, 'description')?.trim()
    const assignee = getOptionalStringFlag(flags, 'assignee')?.trim()
    const weightRaw = getOptionalStringFlag(flags, 'weight')
    const weight = weightRaw === undefined ? undefined : Number(weightRaw)
    if (weight !== undefined && (!Number.isFinite(weight) || weight < 0.1 || weight > 100))
      throw new Error('--weight must be a number from 0.1 to 100.')
    const assigneeBotId = assignee ? (await findBot(client, assignee)).id : undefined
    const result = await callBots<{
      task: { id: string; revision: number; title: string; status: string }
    }>(client, 'bots.tasks.create', {
      ...callerChat(),
      parentTaskId: parent,
      title,
      ...(description ? { description } : {}),
      ...(assigneeBotId ? { assigneeBotId } : {}),
      ...(weight !== undefined ? { weight } : {})
    })
    const task = result.result.task
    printResult(
      result,
      json,
      () => `Created subtask ${task.id} r${task.revision} [${task.status}] ${task.title}`
    )
  },
  'bot cards': async ({ client, json }) => {
    const result = await callBots<{
      cards: {
        botId: string
        specialties: string
        responsibilities: string
        avoid: string
        skills: string[]
        workDirectories: string[]
      }[]
    }>(client, 'bots.peerCards.list', callerChat())
    printResult(result, json, (value) =>
      value.cards.length === 0
        ? 'No public collaboration cards in this group.'
        : value.cards
            .map((card) =>
              [
                `Bot ${card.botId}`,
                `  擅长：${card.specialties || '未填写'}`,
                `  职责：${card.responsibilities || '未填写'}`,
                `  避免分派：${card.avoid || '未填写'}`,
                `  技能：${card.skills.join('、') || '未填写'}`,
                `  工作目录：${card.workDirectories.join('、') || '未填写'}`
              ].join('\n')
            )
            .join('\n\n')
    )
  },
  'bot templates': async ({ client, json }) => {
    const result = await callBots<{
      botName: string
      groupId: string
      templates: {
        title: string
        content: string
        tags: string[]
        pinned: boolean
        revision: number
      }[]
    }>(client, 'bots.groupTemplates.list', callerChat())
    printResult(result, json, (value) =>
      [
        `本群共享模板 · ${value.botName} · ${value.templates.length} 项（只读）`,
        ...value.templates.map((template) =>
          [
            `${template.pinned ? '★ ' : ''}${template.title}  r${template.revision}`,
            template.tags.length ? `  标签：${template.tags.join('、')}` : null,
            template.content
          ]
            .filter(Boolean)
            .join('\n')
        )
      ].join('\n\n')
    )
  },
  'bot announcement ack': async ({ client, json, flags }) => {
    const version = Number(getPresentStringFlag(flags, 'version'))
    if (!Number.isInteger(version) || version < 1)
      throw new Error('Pass --version from the delivered group announcement.')
    const result = await callBots<{ acknowledged: boolean; version: number }>(
      client,
      'bots.announcements.ack',
      { ...callerChat(), version }
    )
    printResult(result, json, (value) => `Acknowledged group announcement v${value.version}`)
  },
  'bot task claim': async ({ client, json, flags }) => {
    const taskId = getPresentStringFlag(flags, 'task')
    const revision = getOptionalStringFlag(flags, 'revision')
    if (!revision) throw new Error('Pass --revision from `orca bot tasks`.')
    const result = await callBots<{
      snapshot: { tasks: { id: string; title: string; status: string }[] }
    }>(client, 'bots.tasks.claim', { ...callerChat(), taskId, expectedRevision: Number(revision) })
    const task = result.result.snapshot.tasks.find((value) => value.id === taskId)
    printResult(
      result,
      json,
      () => `Claimed ${task?.title ?? taskId} (${task?.status ?? 'claimed'})`
    )
  },
  'bot task update': async ({ client, json, flags, cwd }) => {
    const taskId = getPresentStringFlag(flags, 'task')
    const revision = getOptionalStringFlag(flags, 'revision')
    const status = getOptionalStringFlag(flags, 'status')
    const progress = getOptionalNonNegativeIntegerFlag(flags, 'progress')
    const failureMessage = getOptionalStringFlag(flags, 'error')?.trim()
    const failureSolution = getOptionalStringFlag(flags, 'solution')?.trim()
    const inlineDelivery = getOptionalStringFlag(flags, 'delivery')?.trim()
    const deliveryFile = getOptionalStringFlag(flags, 'delivery-file')?.trim()
    if (inlineDelivery && deliveryFile)
      throw new Error('Pass either --delivery or --delivery-file, not both.')
    let delivery = inlineDelivery
    if (deliveryFile) {
      const reportPath = resolve(cwd, deliveryFile)
      try {
        delivery = readFileSync(reportPath, 'utf8').trim()
      } catch {
        throw new Error(`Could not read delivery report: ${reportPath}`)
      }
      if (!delivery) throw new Error(`Delivery report is empty: ${reportPath}`)
    }
    const artifacts = getPresentNonBlankRepeatedStringFlag(flags, 'artifact').map((raw) => {
      if (/^https?:\/\//i.test(raw)) return { path: raw, kind: 'url' as const }
      const absolute = resolve(cwd, raw)
      try {
        const stat = statSync(absolute)
        return {
          path: absolute,
          kind: stat.isDirectory() ? ('directory' as const) : ('file' as const)
        }
      } catch {
        return { path: absolute, kind: 'missing' as const }
      }
    })
    if (!revision) throw new Error('Pass --revision from `orca bot tasks`.')
    if (!status && progress === undefined && !delivery && artifacts.length === 0)
      throw new Error(
        'Pass --status in_progress|blocked|review, --progress 0..100 and/or --delivery / --delivery-file / --artifact.'
      )
    if (delivery && status && status !== 'review')
      throw new Error('--delivery is only for submitting status review.')
    if (status && !['in_progress', 'blocked', 'review', 'failed'].includes(status))
      throw new Error('Bot task status accepts in_progress, blocked, review or failed.')
    if (status === 'failed' && (!failureMessage || !failureSolution))
      throw new Error(
        'Reporting failed needs both --error <what went wrong> and --solution <how to recover>.'
      )
    if ((failureMessage || failureSolution) && status !== 'failed')
      throw new Error('--error and --solution are only for reporting status failed.')
    const result = await callBots<{
      snapshot: { tasks: { id: string; title: string; status: string }[] }
    }>(client, 'bots.tasks.update', {
      ...callerChat(),
      taskId,
      expectedRevision: Number(revision),
      patch: { ...(status ? { status } : {}), ...(progress !== undefined ? { progress } : {}) },
      ...(delivery ? { delivery } : {}),
      ...(failureMessage ? { error: failureMessage } : {}),
      ...(failureSolution ? { solution: failureSolution } : {}),
      ...(artifacts.length > 0 ? { artifacts } : {})
    })
    const task = result.result.snapshot.tasks.find((value) => value.id === taskId)
    printResult(
      result,
      json,
      () => `Updated ${task?.title ?? taskId} (${task?.status ?? 'updated'})`
    )
  },
  'bot task follow-up': async ({ client, json, flags }) => {
    const taskId = getPresentStringFlag(flags, 'task')
    const revision = getOptionalStringFlag(flags, 'revision')
    const decision = getPresentStringFlag(flags, 'decision')?.trim()
    if (!revision) throw new Error('Pass --revision from orca bot tasks.')
    if (!decision) throw new Error('Pass --decision with your decision and reasons.')
    const result = await callBots<{
      snapshot: { tasks: { id: string; title: string; status: string; revision: number }[] }
    }>(client, 'bots.tasks.followUp', {
      ...callerChat(),
      taskId,
      expectedRevision: Number(revision),
      decision
    })
    const task = result.result.snapshot.tasks.find((value) => value.id === taskId)
    printResult(
      result,
      json,
      () =>
        `Reported follow-up decision for ${task?.title ?? taskId} (${task?.status ?? 'review'}, r${task?.revision ?? '?'})`
    )
  },
  'bot work forget': async ({ client, json }) => {
    const result = await callBots<{ forgotten: boolean }>(client, 'bots.work.forget', callerChat())
    printResult(result, json, (value) =>
      value.forgotten
        ? "Forgot this conversation's work; its next request starts fresh."
        : 'This conversation had no work to forget.'
    )
  }
}
