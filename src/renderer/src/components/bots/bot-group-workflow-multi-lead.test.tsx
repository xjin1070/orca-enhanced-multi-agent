// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Bot } from '../../../../shared/bot-types'
import { BotGroupWorkflowActionBar } from './BotGroupWorkflowActionBar'
import { BotGroupWorkflowControl } from './BotGroupWorkflowControl'
import {
  BOT_GROUP_WORKFLOW_STORAGE_KEY,
  botGroupWorkflowState,
  botGroupWorkflowTaskDraft,
  recordBotGroupWorkflowDispatch,
  resetBotGroupWorkflowStoreForTests,
  setBotGroupAllowSubagents,
  setBotGroupLeadAgent,
  setBotGroupLeadAgents,
  setBotGroupWorkflowMode,
  toggleBotGroupLeadAgent,
  workflowActiveLeadBotIds,
  workflowOutgoingText,
  workflowTaskPoolNotice,
  type BotGroupWorkflowPoolTask
} from './bot-group-workflow'

vi.mock('./avatars/BotAvatar', () => ({ BotAvatar: () => null }))

afterEach(() => {
  cleanup()
  window.localStorage.clear()
  resetBotGroupWorkflowStoreForTests()
})

const names: Record<string, string> = { ds: 'DS', codex: 'Codex', claude: 'Claudebot' }

function makeControlProps(groupId: string) {
  const memberIds = ['ds', 'codex', 'claude']
  const group = {
    id: groupId,
    hostId: 'local',
    members: memberIds.map((botId) => ({ botId }))
  } as unknown as Parameters<typeof BotGroupWorkflowControl>[0]['group']
  const members = memberIds.map((id) => ({
    id,
    hostId: 'local',
    name: names[id]
  })) as unknown as Bot[]
  return { group, members }
}

async function openMenu(trigger: HTMLElement): Promise<HTMLElement> {
  fireEvent.pointerDown(trigger)
  fireEvent.click(trigger)
  return await screen.findByRole('menu')
}

describe('multi-lead workflow config', () => {
  it('keeps the legacy single-lead setter as a one-item selection and toggles an ordered multi-lead set', () => {
    expect(botGroupWorkflowState('g').config).toEqual({
      mode: 'discuss',
      leadBotIds: [],
      leadBotId: null
    })
    setBotGroupLeadAgent('g', 'ds')
    expect(botGroupWorkflowState('g').config).toEqual({
      mode: 'discuss',
      leadBotIds: ['ds'],
      leadBotId: 'ds'
    })
    setBotGroupWorkflowMode('g', 'lead', 'codex')
    expect(botGroupWorkflowState('g').config).toEqual({
      mode: 'lead',
      leadBotIds: ['codex'],
      leadBotId: 'codex'
    })
    setBotGroupLeadAgents('g', ['ds', 'codex', 'ds', '', 'claude', 'codex'])
    expect(botGroupWorkflowState('g').config).toEqual({
      mode: 'lead',
      leadBotIds: ['ds', 'codex', 'claude'],
      leadBotId: 'ds'
    })
    toggleBotGroupLeadAgent('g', 'codex')
    expect(botGroupWorkflowState('g').config).toEqual({
      mode: 'lead',
      leadBotIds: ['ds', 'claude'],
      leadBotId: 'ds'
    })
    expect(workflowActiveLeadBotIds(botGroupWorkflowState('g').config)).toEqual(['ds', 'claude'])
    toggleBotGroupLeadAgent('g', 'codex')
    expect(botGroupWorkflowState('g').config).toEqual({
      mode: 'lead',
      leadBotIds: ['ds', 'claude', 'codex'],
      leadBotId: 'ds'
    })
    toggleBotGroupLeadAgent('g', 'ds')
    expect(botGroupWorkflowState('g').config).toEqual({
      mode: 'lead',
      leadBotIds: ['claude', 'codex'],
      leadBotId: 'claude'
    })
    setBotGroupLeadAgent('g', null)
    expect(botGroupWorkflowState('g').config).toEqual({
      mode: 'lead',
      leadBotIds: [],
      leadBotId: null
    })
  })

  it('migrates legacy persisted leadBotId records and rewrites canonical leadBotIds', () => {
    localStorage.setItem(
      BOT_GROUP_WORKFLOW_STORAGE_KEY,
      JSON.stringify({
        legacyLead: { mode: 'lead', leadBotId: 'codex' },
        legacyStrict: { mode: 'strict', leadBotId: 'ds', allowSubagents: false },
        legacyClaim: { mode: 'claim', leadBotId: null },
        canonical: { mode: 'lead', leadBotIds: ['ds', 'codex', 'ds'], leadBotId: 'stale' },
        malformed: { mode: 'arena', leadBotIds: 'ds' }
      })
    )
    expect(botGroupWorkflowState('legacyLead').config).toEqual({
      mode: 'lead',
      leadBotIds: ['codex'],
      leadBotId: 'codex'
    })
    expect(botGroupWorkflowState('legacyStrict').config).toEqual({
      mode: 'strict',
      leadBotIds: ['ds'],
      leadBotId: 'ds',
      allowSubagents: false
    })
    expect(botGroupWorkflowState('legacyClaim').config).toEqual({
      mode: 'claim',
      leadBotIds: [],
      leadBotId: null
    })
    expect(botGroupWorkflowState('canonical').config).toEqual({
      mode: 'lead',
      leadBotIds: ['ds', 'codex'],
      leadBotId: 'ds'
    })
    expect(botGroupWorkflowState('malformed').config).toEqual({
      mode: 'arena',
      leadBotIds: [],
      leadBotId: null
    })
    const persisted = JSON.parse(localStorage.getItem(BOT_GROUP_WORKFLOW_STORAGE_KEY) ?? '{}')
    expect(persisted.legacyLead).toEqual({
      mode: 'lead',
      leadBotIds: ['codex'],
      leadBotId: 'codex'
    })
    expect(persisted.legacyStrict).toEqual({
      mode: 'strict',
      leadBotIds: ['ds'],
      leadBotId: 'ds',
      allowSubagents: false
    })
    expect(persisted.canonical).toEqual({
      mode: 'lead',
      leadBotIds: ['ds', 'codex'],
      leadBotId: 'ds'
    })
    expect(persisted.malformed).toEqual({ mode: 'arena', leadBotIds: [], leadBotId: null })
  })

  it('persists the whole multi-lead set across reload and non-lead modes', () => {
    setBotGroupWorkflowMode('roundtrip', 'lead', 'ds')
    toggleBotGroupLeadAgent('roundtrip', 'codex')
    setBotGroupWorkflowMode('roundtrip', 'claim')
    expect(botGroupWorkflowState('roundtrip').config).toEqual({
      mode: 'claim',
      leadBotIds: ['ds', 'codex'],
      leadBotId: 'ds'
    })
    resetBotGroupWorkflowStoreForTests()
    expect(botGroupWorkflowState('roundtrip').config).toEqual({
      mode: 'claim',
      leadBotIds: ['ds', 'codex'],
      leadBotId: 'ds'
    })
  })

  it('preserves the lead set across mode switches while strict only targets and seeds leadBotIds[0]', () => {
    setBotGroupWorkflowMode('room', 'lead', 'ds')
    toggleBotGroupLeadAgent('room', 'codex')
    toggleBotGroupLeadAgent('room', 'claude')
    setBotGroupWorkflowMode('room', 'strict')
    let config = botGroupWorkflowState('room').config
    expect(config).toEqual({
      mode: 'strict',
      leadBotIds: ['ds', 'codex', 'claude'],
      leadBotId: 'ds',
      allowSubagents: false
    })
    expect(workflowActiveLeadBotIds(config)).toEqual(['ds'])
    const strictOutgoing = workflowOutgoingText(
      config,
      names,
      '@Codex 和 @Claudebot 看 @everyone，@DS 请总结'
    )
    expect(strictOutgoing).toContain('@DS 〔严格省流〕')
    expect(strictOutgoing).toContain('Codex 和 Claudebot 看 everyone，@DS 请总结')
    expect(strictOutgoing).not.toContain('@Codex')
    expect(strictOutgoing).not.toContain('@Claudebot')
    expect(strictOutgoing).not.toContain('@everyone')
    expect(botGroupWorkflowTaskDraft(config, '总结')).toBeNull()
    recordBotGroupWorkflowDispatch('room', config, ['ds', 'codex', 'claude'], '总结')
    expect(Object.keys(botGroupWorkflowState('room').assignments)).toEqual(['ds'])
    expect(botGroupWorkflowState('room').assignments.ds).toMatchObject({
      title: '省流执行：总结',
      status: 'pending'
    })
    setBotGroupWorkflowMode('room', 'claim')
    config = botGroupWorkflowState('room').config
    expect(config).toEqual({
      mode: 'claim',
      leadBotIds: ['ds', 'codex', 'claude'],
      leadBotId: 'ds'
    })
    expect(workflowActiveLeadBotIds(config)).toEqual([])
    setBotGroupWorkflowMode('room', 'arena')
    setBotGroupWorkflowMode('room', 'discuss')
    setBotGroupWorkflowMode('room', 'lead')
    config = botGroupWorkflowState('room').config
    expect(config).toEqual({ mode: 'lead', leadBotIds: ['ds', 'codex', 'claude'], leadBotId: 'ds' })
    setBotGroupWorkflowMode('room', 'strict', 'codex')
    expect(botGroupWorkflowState('room').config).toEqual({
      mode: 'strict',
      leadBotIds: ['codex'],
      leadBotId: 'codex',
      allowSubagents: false
    })
    setBotGroupWorkflowMode('room', 'lead', undefined)
    expect(botGroupWorkflowState('room').config).toEqual({
      mode: 'lead',
      leadBotIds: ['codex'],
      leadBotId: 'codex'
    })
    setBotGroupWorkflowMode('room', 'claim')
    setBotGroupWorkflowMode('room', 'lead', null)
    expect(botGroupWorkflowState('room').config).toEqual({
      mode: 'lead',
      leadBotIds: [],
      leadBotId: null
    })
  })
})

describe('multi-lead prompts and durable tasks', () => {
  it('mentions every selected lead with cross-check instructions and keeps single-lead wording byte-compatible', () => {
    setBotGroupWorkflowMode('multi', 'lead', 'ds')
    toggleBotGroupLeadAgent('multi', 'codex')
    expect(botGroupWorkflowState('multi').config).toEqual({
      mode: 'lead',
      leadBotIds: ['ds', 'codex'],
      leadBotId: 'ds'
    })
    const outgoing = workflowOutgoingText(
      botGroupWorkflowState('multi').config,
      names,
      '@Claudebot 帮我核对 @DS @Codex @everyone'
    )
    expect(outgoing).toContain('@DS @Codex 〔主 Agent 统筹 · 多主协同〕')
    expect(outgoing).toContain(
      '多主协同/交叉核验：各自独立拆解并互相核验关键结论，主汇总需标注分歧。'
    )
    expect(outgoing).toContain(
      '可调用自己的原生子 Agent 并行处理子任务，结果由你核验并代表你汇报。'
    )
    expect(outgoing).toContain('Claudebot 帮我核对 @DS @Codex everyone')
    expect(outgoing).not.toContain('@Claudebot')
    expect(outgoing).not.toContain('@everyone')
    toggleBotGroupLeadAgent('multi', 'ds')
    toggleBotGroupLeadAgent('multi', 'ds')
    expect(botGroupWorkflowState('multi').config.leadBotIds).toEqual(['codex', 'ds'])
    expect(
      workflowOutgoingText(botGroupWorkflowState('multi').config, names, '交叉核验')
    ).toContain('@Codex @DS 〔主 Agent 统筹 · 多主协同〕')
    setBotGroupAllowSubagents('multi', false)
    const withoutChildren = workflowOutgoingText(
      botGroupWorkflowState('multi').config,
      names,
      '交叉核验'
    )
    expect(withoutChildren).not.toContain('原生子 Agent')
    expect(withoutChildren).toContain(
      '多主协同/交叉核验：各自独立拆解并互相核验关键结论，主汇总需标注分歧。'
    )
    expect(workflowOutgoingText(botGroupWorkflowState('multi').config, {}, 'hello')).toBe('hello')
    const single = {
      ...botGroupWorkflowState('multi').config,
      leadBotIds: ['ds'],
      leadBotId: 'ds',
      allowSubagents: true
    }
    expect(workflowOutgoingText(single, names, '做设计')).toBe(
      '@DS 〔主 Agent 统筹〕请先拆解任务、明确负责人和交付顺序，协调成员完成后验收并汇总给主人。可调用自己的原生子 Agent 并行处理子任务，结果由你核验并代表你汇报。\n做设计'
    )
  })

  it('keeps durable task drafts single-assignee on the first lead and documents the backend limit in the pool notice', () => {
    setBotGroupWorkflowMode('task', 'lead', 'ds')
    toggleBotGroupLeadAgent('task', 'codex')
    toggleBotGroupLeadAgent('task', 'claude')
    const config = botGroupWorkflowState('task').config
    expect(botGroupWorkflowTaskDraft(config, '  写论文  ')).toEqual({
      title: '统筹：写论文',
      description: '写论文',
      assigneeBotId: 'ds',
      progressMode: 'rollup'
    })
    const poolTask: BotGroupWorkflowPoolTask = {
      id: 'task-lead',
      revision: 1,
      title: '统筹：写论文',
      status: 'pending',
      assigneeBotId: 'ds',
      progress: 0,
      parentTaskId: null,
      createdAt: 100
    }
    const notice = workflowTaskPoolNotice(poolTask, config, 'DS', names)
    expect(notice).toContain('负责人：DS（主负责人；多主协同：DS、Codex、Claudebot）')
    expect(notice).toContain(
      '多主协同/交叉核验：各自独立拆解并互相核验关键结论，主汇总需标注分歧。'
    )
    expect(notice).toContain('任务池当前仅支持单 assignee')
    expect(notice).toContain('DS、Codex、Claudebot，请先运行 orca bot tasks 查看此任务')
    recordBotGroupWorkflowDispatch('task', config, ['ds', 'codex', 'claude', 'other'], '写论文')
    const assignments = botGroupWorkflowState('task').assignments
    expect(Object.keys(assignments)).toEqual(['ds', 'codex', 'claude'])
    expect(assignments.ds).toMatchObject({ title: '统筹：写论文', status: 'pending' })
    expect(assignments.codex).toMatchObject({ title: '统筹：写论文', status: 'pending' })
    expect(assignments.claude).toMatchObject({ title: '统筹：写论文', status: 'pending' })
    expect(assignments.other).toBeUndefined()
    setBotGroupLeadAgents('task', [])
    expect(botGroupWorkflowTaskDraft(botGroupWorkflowState('task').config, '写论文')).toBeNull()
  })
})

describe('multi-lead workflow control and action bar', () => {
  it('shows every selected lead, keeps the menu open while toggling checkboxes, and updates primary and status live', async () => {
    setBotGroupWorkflowMode('ui-room', 'lead', 'ds')
    toggleBotGroupLeadAgent('ui-room', 'codex')
    const { group, members } = makeControlProps('ui-room')
    const onSubmit = vi.fn()
    render(
      <>
        <BotGroupWorkflowControl group={group} members={members} />
        <BotGroupWorkflowActionBar group={group} members={members} onSubmit={onSubmit} />
      </>
    )
    const trigger = screen.getByRole('button', { name: '选择主 Agent' })
    expect(trigger.getAttribute('data-bot-workflow-lead')).toBe('ds')
    expect(trigger.getAttribute('data-bot-workflow-leads')).toBe('ds,codex')
    expect(trigger.textContent).toContain('DS、Codex')
    expect(trigger.querySelector('[data-bot-workflow-lead-count="2"]')).toBeTruthy()
    expect(screen.getByRole('button', { name: '发送给主 Agent' }).hasAttribute('disabled')).toBe(
      false
    )
    expect(screen.getByText(/多主协同 · 主 Agent DS、Codex · 成员等待统筹分配/)).toBeTruthy()
    const menu = await openMenu(trigger)
    expect(within(menu).queryByRole('menuitemradio')).toBeNull()
    expect(screen.getByRole('menuitemcheckbox', { name: 'DS' }).getAttribute('aria-checked')).toBe(
      'true'
    )
    expect(
      screen.getByRole('menuitemcheckbox', { name: 'Codex' }).getAttribute('aria-checked')
    ).toBe('true')
    const claudebot = screen.getByRole('menuitemcheckbox', { name: 'Claudebot' })
    expect(claudebot.getAttribute('aria-checked')).toBe('false')
    fireEvent.click(claudebot)
    expect(screen.getByRole('menu')).toBeTruthy()
    expect(botGroupWorkflowState('ui-room').config).toEqual({
      mode: 'lead',
      leadBotIds: ['ds', 'codex', 'claude'],
      leadBotId: 'ds'
    })
    expect(
      screen.getByRole('menuitemcheckbox', { name: 'Claudebot' }).getAttribute('aria-checked')
    ).toBe('true')
    expect(trigger.textContent).toContain('DS、Codex、Claudebot')
    expect(trigger.getAttribute('data-bot-workflow-leads')).toBe('ds,codex,claude')
    fireEvent.click(screen.getByRole('menuitemcheckbox', { name: 'DS' }))
    expect(screen.getByRole('menu')).toBeTruthy()
    expect(botGroupWorkflowState('ui-room').config).toEqual({
      mode: 'lead',
      leadBotIds: ['codex', 'claude'],
      leadBotId: 'codex'
    })
    expect(trigger.getAttribute('data-bot-workflow-lead')).toBe('codex')
    expect(trigger.textContent).toContain('Codex、Claudebot')
    expect(trigger.querySelector('[data-bot-workflow-lead-count="2"]')).toBeTruthy()
    expect(screen.getByText(/多主协同 · 主 Agent Codex、Claudebot/)).toBeTruthy()
    expect(screen.getByRole('menuitemcheckbox', { name: 'DS' }).getAttribute('aria-checked')).toBe(
      'false'
    )
    fireEvent.keyDown(document.activeElement ?? document.body, { key: 'Escape' })
    await waitFor(() => expect(screen.queryByRole('menu')).toBeNull())
    fireEvent.click(screen.getByRole('button', { name: '发送给主 Agent' }))
    expect(onSubmit).toHaveBeenCalledTimes(1)
  })

  it('keeps the picked set through mode switches and limits strict selection to one executor', async () => {
    setBotGroupWorkflowMode('ui-mode', 'lead', 'ds')
    toggleBotGroupLeadAgent('ui-mode', 'codex')
    const { group, members } = makeControlProps('ui-mode')
    const onSubmit = vi.fn()
    render(
      <>
        <BotGroupWorkflowControl group={group} members={members} />
        <BotGroupWorkflowActionBar group={group} members={members} onSubmit={onSubmit} />
      </>
    )
    let modeTrigger = screen.getByRole('button', { name: '运行模式：主 Agent 统筹' })
    let modeMenu = await openMenu(modeTrigger)
    fireEvent.click(within(modeMenu).getByRole('menuitem', { name: /严格省流/ }))
    await waitFor(() => expect(botGroupWorkflowState('ui-mode').config.mode).toBe('strict'))
    expect(botGroupWorkflowState('ui-mode').config).toEqual({
      mode: 'strict',
      leadBotIds: ['ds', 'codex'],
      leadBotId: 'ds',
      allowSubagents: false
    })
    expect(screen.getByText(/严格省流 · 仅 DS 回答/)).toBeTruthy()
    expect(screen.getByRole('button', { name: '严格省流发送' }).hasAttribute('disabled')).toBe(
      false
    )
    // Back to lead without touching the executor picker: the full set is still there.
    modeTrigger = screen.getByRole('button', { name: '运行模式：严格省流' })
    modeMenu = await openMenu(modeTrigger)
    fireEvent.click(within(modeMenu).getByRole('menuitem', { name: /主 Agent 统筹/ }))
    await waitFor(() => expect(botGroupWorkflowState('ui-mode').config.mode).toBe('lead'))
    expect(botGroupWorkflowState('ui-mode').config).toEqual({
      mode: 'lead',
      leadBotIds: ['ds', 'codex'],
      leadBotId: 'ds'
    })
    expect(screen.getByRole('button', { name: '选择主 Agent' }).textContent).toContain('DS、Codex')
    // Strict again: only the first lead is shown as the executor and the menu is single-select.
    modeTrigger = screen.getByRole('button', { name: '运行模式：主 Agent 统筹' })
    modeMenu = await openMenu(modeTrigger)
    fireEvent.click(within(modeMenu).getByRole('menuitem', { name: /严格省流/ }))
    await waitFor(() => expect(botGroupWorkflowState('ui-mode').config.mode).toBe('strict'))
    expect(botGroupWorkflowState('ui-mode').config.leadBotIds).toEqual(['ds', 'codex'])
    const leadTrigger = screen.getByRole('button', { name: '选择严格省流执行 Agent' })
    expect(leadTrigger.getAttribute('data-bot-workflow-lead')).toBe('ds')
    expect(leadTrigger.getAttribute('data-bot-workflow-leads')).toBe('ds')
    expect(leadTrigger.textContent).toContain('执行 Agent')
    expect(leadTrigger.textContent).toContain('DS')
    expect(leadTrigger.textContent).not.toContain('Codex')
    const execMenu = await openMenu(leadTrigger)
    expect(within(execMenu).queryByRole('menuitemcheckbox')).toBeNull()
    expect(
      within(execMenu).getByRole('menuitemradio', { name: 'DS' }).getAttribute('aria-checked')
    ).toBe('true')
    expect(
      within(execMenu).getByRole('menuitemradio', { name: 'Codex' }).getAttribute('aria-checked')
    ).toBe('false')
    fireEvent.click(within(execMenu).getByRole('menuitemradio', { name: 'Codex' }))
    await waitFor(() =>
      expect(botGroupWorkflowState('ui-mode').config.leadBotIds).toEqual(['codex'])
    )
    expect(botGroupWorkflowState('ui-mode').config).toEqual({
      mode: 'strict',
      leadBotIds: ['codex'],
      leadBotId: 'codex',
      allowSubagents: false
    })
    await waitFor(() => expect(leadTrigger.getAttribute('data-bot-workflow-lead')).toBe('codex'))
    await waitFor(() => expect(screen.getByText(/严格省流 · 仅 Codex 回答/)).toBeTruthy())
  })
})
