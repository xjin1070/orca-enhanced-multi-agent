// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Bot } from '../../../../shared/bot-types'
import { BotGroupWorkflowActionBar } from './BotGroupWorkflowActionBar'
import {
  botGroupAssignmentDisplayLabel,
  botGroupWorkflowAllowsSubagents,
  botGroupWorkflowState,
  botGroupWorkflowTaskDraft,
  reconcileBotGroupWorkflowTasks,
  workflowTaskPoolNotice,
  type BotGroupWorkflowPoolTask,
  recordBotGroupWorkflowDispatch,
  reconcileBotGroupWorkflow,
  resetBotGroupWorkflowStoreForTests,
  setBotGroupAllowSubagents,
  setBotGroupLeadAgent,
  setBotGroupWorkflowMode,
  workflowOutgoingText
} from './bot-group-workflow'

afterEach(() => {
  cleanup()
  window.localStorage.clear()
  resetBotGroupWorkflowStoreForTests()
})

const names = { ds: 'DS', codex: 'Codex', claude: 'Claudebot' }
describe('prototype Agent Collaboration workflow modes', () => {
  it('defaults to discuss, persists modes, annotates prompts and seeds only the lead for coordinator mode', () => {
    expect(botGroupWorkflowState('g').config).toEqual({
      mode: 'discuss',
      leadBotIds: [],
      leadBotId: null
    })
    expect(
      workflowOutgoingText({ mode: 'discuss', leadBotIds: [], leadBotId: null }, names, 'hello')
    ).toBe('hello')
    setBotGroupWorkflowMode('g', 'lead', 'ds')
    expect(botGroupWorkflowState('g').config).toEqual({
      mode: 'lead',
      leadBotIds: ['ds'],
      leadBotId: 'ds'
    })
    expect(workflowOutgoingText(botGroupWorkflowState('g').config, names, '写论文')).toContain(
      '@DS 〔主 Agent 统筹〕'
    )
    recordBotGroupWorkflowDispatch(
      'g',
      botGroupWorkflowState('g').config,
      ['ds', 'codex', 'claude'],
      '写论文'
    )
    const task = botGroupWorkflowState('g').assignments.ds!
    expect(task).toMatchObject({ title: '统筹：写论文', status: 'pending' })
    expect(Object.keys(botGroupWorkflowState('g').assignments)).toEqual(['ds'])
    reconcileBotGroupWorkflow('g', new Map([['ds', true]]))
    expect(botGroupWorkflowState('g').assignments.ds?.status).toBe('running')
    reconcileBotGroupWorkflow('g', new Map([['ds', false]]))
    expect(botGroupWorkflowState('g').assignments.ds?.status).toBe('finished')
    setBotGroupLeadAgent('g', 'codex')
    expect(botGroupWorkflowState('g').config.leadBotId).toBe('codex')
    expect(
      workflowOutgoingText(botGroupWorkflowState('g').config, names, '@Claudebot 帮我看 @everyone')
    ).toContain('Claudebot 帮我看 everyone')
    expect(
      workflowOutgoingText(botGroupWorkflowState('g').config, names, '@Claudebot 帮我看 @everyone')
    ).not.toContain('@Claudebot')
    expect(
      workflowOutgoingText(botGroupWorkflowState('g').config, names, '@Claudebot 帮我看 @everyone')
    ).not.toContain('@everyone')
    expect(botGroupWorkflowState('g').assignments).toEqual({})
  })

  it('publishes claim tasks to every member, gives every arena candidate the same brief and ignores commands', () => {
    setBotGroupWorkflowMode('claim-room', 'claim')
    expect(
      workflowOutgoingText(botGroupWorkflowState('claim-room').config, names, '做设计')
    ).toContain('@everyone 〔成员自主认领〕')
    recordBotGroupWorkflowDispatch(
      'claim-room',
      botGroupWorkflowState('claim-room').config,
      ['ds', 'codex'],
      '做设计'
    )
    expect(
      Object.values(botGroupWorkflowState('claim-room').assignments).map((task) => task.title)
    ).toEqual(['待认领：做设计', '待认领：做设计'])
    setBotGroupWorkflowMode('claim-room', 'arena')
    expect(
      workflowOutgoingText(botGroupWorkflowState('claim-room').config, names, '做设计')
    ).toContain('@everyone 〔并行评比〕')
    recordBotGroupWorkflowDispatch(
      'claim-room',
      botGroupWorkflowState('claim-room').config,
      ['ds', 'codex'],
      '做设计'
    )
    expect(
      Object.values(botGroupWorkflowState('claim-room').assignments).map((task) => task.title)
    ).toEqual(['独立方案：做设计', '独立方案：做设计'])
    expect(
      workflowOutgoingText(botGroupWorkflowState('claim-room').config, names, '/compact')
    ).toBe('/compact')
  })

  it('strict token-saving mode targets one executor, forbids handoff/exploration and seeds only that Agent', () => {
    setBotGroupWorkflowMode('strict-room', 'strict', 'ds')
    const config = botGroupWorkflowState('strict-room').config
    expect(config).toEqual({
      mode: 'strict',
      leadBotIds: ['ds'],
      leadBotId: 'ds',
      allowSubagents: false
    })
    const outgoing = workflowOutgoingText(config, names, '总结这个函数')
    expect(outgoing).toContain('@DS 〔严格省流〕')
    expect(outgoing).toContain('不转交、不@其他成员')
    expect(outgoing).toContain('不要探索性读取、重复验证或过程汇报')
    expect(outgoing).not.toContain('@everyone')
    expect(outgoing).not.toContain('原生子 Agent')
    expect(botGroupWorkflowAllowsSubagents(config)).toBe(false)
    setBotGroupAllowSubagents('strict-room', true)
    const withChildren = workflowOutgoingText(
      botGroupWorkflowState('strict-room').config,
      names,
      '总结这个函数'
    )
    expect(withChildren).toContain('严格省流·允许子Agent')
    expect(withChildren).toContain('可调用你自己的原生子 Agent')
    expect(withChildren).not.toContain('@everyone')
    setBotGroupAllowSubagents('strict-room', false)
    recordBotGroupWorkflowDispatch('strict-room', config, ['ds', 'codex', 'claude'], '总结这个函数')
    expect(Object.keys(botGroupWorkflowState('strict-room').assignments)).toEqual(['ds'])
    expect(botGroupWorkflowState('strict-room').assignments.ds?.title).toBe(
      '省流执行：总结这个函数'
    )
  })

  it('changes the bottom action label per mode and submits through the native composer path', () => {
    const group = {
      id: 'g',
      hostId: 'local',
      members: [{ botId: 'ds' }, { botId: 'codex' }]
    } as unknown as Parameters<typeof BotGroupWorkflowActionBar>[0]['group']
    const members = [
      { id: 'ds', hostId: 'local', name: 'DS' },
      { id: 'codex', hostId: 'local', name: 'Codex' }
    ] as unknown as Bot[]
    const onSubmit = vi.fn()
    const view = render(
      <BotGroupWorkflowActionBar group={group} members={members} onSubmit={onSubmit} />
    )
    const actionBar = document.querySelector('[data-bot-workflow-action-bar]') as HTMLElement
    expect(actionBar.className).toContain('mx-auto')
    expect(actionBar.className).toContain('max-w-(--chat-content-max-width)')
    expect(actionBar.querySelector('[data-bot-workflow-status]')?.className).toContain(
      'justify-self-start'
    )
    expect(screen.getByRole('button', { name: '发送到群聊' }).className).toContain(
      'justify-self-end'
    )
    expect(screen.getByRole('button', { name: '发送到群聊' })).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: '发送到群聊' }))
    expect(onSubmit).toHaveBeenCalledTimes(1)
    setBotGroupWorkflowMode('g', 'lead', null)
    view.rerender(<BotGroupWorkflowActionBar group={group} members={members} onSubmit={onSubmit} />)
    expect(screen.getByRole('button', { name: '先选择主 Agent' }).hasAttribute('disabled')).toBe(
      true
    )
    setBotGroupLeadAgent('g', 'ds')
    view.rerender(<BotGroupWorkflowActionBar group={group} members={members} onSubmit={onSubmit} />)
    expect(screen.getByRole('button', { name: '发送给主 Agent' })).toBeTruthy()
    setBotGroupWorkflowMode('g', 'claim')
    view.rerender(<BotGroupWorkflowActionBar group={group} members={members} onSubmit={onSubmit} />)
    expect(screen.getByRole('button', { name: '发布到任务池' })).toBeTruthy()
    setBotGroupWorkflowMode('g', 'arena')
    view.rerender(<BotGroupWorkflowActionBar group={group} members={members} onSubmit={onSubmit} />)
    expect(screen.getByRole('button', { name: '发起并行评比' })).toBeTruthy()
    setBotGroupWorkflowMode('g', 'strict', null)
    view.rerender(<BotGroupWorkflowActionBar group={group} members={members} onSubmit={onSubmit} />)
    expect(screen.getByRole('button', { name: '先选择执行 Agent' }).hasAttribute('disabled')).toBe(
      true
    )
    setBotGroupLeadAgent('g', 'ds')
    view.rerender(<BotGroupWorkflowActionBar group={group} members={members} onSubmit={onSubmit} />)
    expect(screen.getByRole('button', { name: '严格省流发送' })).toBeTruthy()
    expect(screen.getByText(/严格省流 · 仅 DS 回答/)).toBeTruthy()
  })

  it('creates durable claim and lead tasks, emits task-pool instructions and projects backend progress', () => {
    expect(
      botGroupWorkflowTaskDraft({ mode: 'discuss', leadBotIds: [], leadBotId: null }, '做设计')
    ).toBeNull()
    expect(
      botGroupWorkflowTaskDraft({ mode: 'claim', leadBotIds: [], leadBotId: null }, '/compact')
    ).toBeNull()
    expect(
      botGroupWorkflowTaskDraft({ mode: 'claim', leadBotIds: [], leadBotId: null }, '做设计')
    ).toEqual({
      title: '做设计',
      description: '做设计',
      assigneeBotId: null
    })
    expect(
      botGroupWorkflowTaskDraft({ mode: 'lead', leadBotIds: ['ds'], leadBotId: 'ds' }, '写论文')
    ).toEqual({
      title: '统筹：写论文',
      description: '写论文',
      assigneeBotId: 'ds',
      progressMode: 'rollup'
    })
    const claimTask: BotGroupWorkflowPoolTask = {
      id: 'task-claim',
      revision: 1,
      title: '做设计',
      status: 'pending',
      assigneeBotId: null,
      progress: 0,
      parentTaskId: null,
      createdAt: 100
    }
    setBotGroupWorkflowMode('durable-claim', 'claim')
    const claimConfig = botGroupWorkflowState('durable-claim').config
    recordBotGroupWorkflowDispatch(
      'durable-claim',
      claimConfig,
      ['ds', 'codex'],
      '做设计',
      claimTask
    )
    expect(botGroupWorkflowState('durable-claim').assignments).toEqual({})
    const claimNotice = workflowTaskPoolNotice(claimTask, claimConfig)
    expect(claimNotice).toContain('taskId：task-claim · revision：1')
    expect(claimNotice).toContain('orca bot task claim --task task-claim --revision 1')
    expect(claimNotice).toContain('--status in_progress --progress')
    expect(claimNotice).toContain(
      '--status review --progress 100 --delivery-file <验收报告.md> --artifact'
    )
    expect(claimNotice).toContain('只写一行“已完成”不视为完整交付')
    reconcileBotGroupWorkflowTasks('durable-claim', [
      { ...claimTask, assigneeBotId: 'codex', status: 'claimed', revision: 2 }
    ])
    expect(botGroupWorkflowState('durable-claim').assignments.codex).toMatchObject({
      poolTaskId: 'task-claim',
      status: 'pending',
      revision: 2,
      progress: 0
    })
    reconcileBotGroupWorkflowTasks('durable-claim', [
      { ...claimTask, assigneeBotId: 'codex', status: 'in_progress', progress: 40, revision: 3 }
    ])
    expect(botGroupWorkflowState('durable-claim').assignments.codex).toMatchObject({
      status: 'running',
      progress: 40,
      revision: 3,
      poolStatus: 'in_progress'
    })

    const leadTask: BotGroupWorkflowPoolTask = {
      id: 'task-lead',
      revision: 1,
      title: '统筹：写论文',
      status: 'claimed',
      assigneeBotId: 'ds',
      progress: 0,
      parentTaskId: null,
      createdAt: 200
    }
    setBotGroupWorkflowMode('durable-lead', 'lead', 'ds')
    const leadConfig = botGroupWorkflowState('durable-lead').config
    recordBotGroupWorkflowDispatch('durable-lead', leadConfig, ['ds', 'codex'], '写论文', leadTask)
    expect(botGroupWorkflowState('durable-lead').assignments.ds).toMatchObject({
      poolTaskId: 'task-lead',
      status: 'pending',
      revision: 1
    })
    const leadNotice = workflowTaskPoolNotice(leadTask, leadConfig, 'DS')
    expect(leadNotice).toContain('orca bot task create --parent task-lead')
    expect(leadNotice).toContain('--assignee "成员名或Bot ID"')
    expect(leadNotice).toContain('进度由子任务按权重自动汇总')
    expect(leadNotice).toContain('开始统筹：orca bot task update --task task-lead')
    expect(leadNotice).not.toContain('--progress <0-100> 回写此统筹任务')
    reconcileBotGroupWorkflowTasks('durable-lead', [
      { ...leadTask, status: 'in_progress', progress: 25, revision: 2 },
      {
        id: 'task-child',
        revision: 1,
        title: '实现发布说明',
        status: 'in_progress',
        assigneeBotId: 'codex',
        progress: 60,
        parentTaskId: 'task-lead',
        createdAt: 201
      }
    ])
    expect(botGroupWorkflowState('durable-lead').assignments.ds).toMatchObject({
      status: 'running',
      progress: 25
    })
    expect(
      botGroupAssignmentDisplayLabel(botGroupWorkflowState('durable-lead').assignments.ds!)
    ).toBe('进行中')
    reconcileBotGroupWorkflow('durable-lead', new Map([['ds', false]]))
    expect(botGroupWorkflowState('durable-lead').assignments.ds).toMatchObject({
      status: 'running',
      poolStatus: 'in_progress',
      progress: 25
    })
    expect(botGroupWorkflowState('durable-lead').assignments.codex).toMatchObject({
      title: '实现发布说明',
      parentTaskId: 'task-lead',
      status: 'running',
      progress: 60
    })
    reconcileBotGroupWorkflowTasks('durable-lead', [
      { ...leadTask, status: 'review', progress: 95, revision: 3 },
      {
        id: 'task-child',
        revision: 2,
        title: '实现发布说明',
        status: 'done',
        assigneeBotId: 'codex',
        progress: 100,
        parentTaskId: 'task-lead',
        createdAt: 201
      }
    ])
    expect(
      botGroupAssignmentDisplayLabel(botGroupWorkflowState('durable-lead').assignments.ds!)
    ).toBe('待验收')
    expect(
      botGroupAssignmentDisplayLabel(botGroupWorkflowState('durable-lead').assignments.codex!)
    ).toBe('已完成')
  })
})
