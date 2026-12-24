// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Bot } from '../../../../shared/bot-types'
import { BotGroupWorkflowActionBar } from './BotGroupWorkflowActionBar'
import {
  botGroupWorkflowAllowsSubagents,
  botGroupWorkflowState,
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
    expect(botGroupWorkflowState('g').config).toEqual({ mode: 'discuss', leadBotId: null })
    expect(workflowOutgoingText({ mode: 'discuss', leadBotId: null }, names, 'hello')).toBe('hello')
    setBotGroupWorkflowMode('g', 'lead', 'ds')
    expect(botGroupWorkflowState('g').config).toEqual({ mode: 'lead', leadBotId: 'ds' })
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
    expect(config).toEqual({ mode: 'strict', leadBotId: 'ds', allowSubagents: false })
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
})
