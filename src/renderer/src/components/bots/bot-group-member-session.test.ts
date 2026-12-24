import { afterEach, describe, expect, it, vi } from 'vitest'
import type { NativeChatMessage } from '../../../../shared/native-chat/native-chat-types'
import type { SessionOptionDescriptor } from '../../../../shared/native-chat/input/native-chat-session-options'
import { selectStructuredAgentContextUsage } from '../../../../shared/agent-session/conversation-context/structured-agent-session-context-usage'
import { compactionSizeText, readBotGroupCompactions } from './bot-group-compaction'
import {
  buildBotGroupMemberSessionSnapshot,
  registerBotGroupMemberModelAction,
  registerBotGroupMemberStopAction,
  registerBotGroupMemberSessionAction,
  setBotGroupMemberEffort,
  setBotGroupMemberModel,
  stopBotGroupMemberSession,
  reportedMemberModel,
  resetBotGroupMemberContext,
  resetBotGroupMemberSessionStoreForTests
} from './bot-group-member-session'

afterEach(resetBotGroupMemberSessionStoreForTests)

const modelOptions = (valueSource: string, withReported = false) =>
  [
    {
      id: 'model',
      valueSource,
      kind: {
        type: 'select',
        currentValue: 'deepseek-v4',
        ...(withReported ? { reportedValue: 'deepseek-v4' } : {}),
        choices: [{ value: 'deepseek-v4', label: 'DeepSeek V4.1 Flash' }]
      }
    }
  ] as unknown as SessionOptionDescriptor[]

describe('reportedMemberModel', () => {
  it('shows only a provider/applied current model label, never unknown or catalog-only values', () => {
    expect(reportedMemberModel(modelOptions('reported'))).toBe('DeepSeek V4.1 Flash')
    expect(reportedMemberModel(modelOptions('applied'))).toBe('DeepSeek V4.1 Flash')
    expect(reportedMemberModel(modelOptions('unknown'))).toBeUndefined()
    expect(reportedMemberModel(modelOptions('default'))).toBeUndefined()
    expect(reportedMemberModel(modelOptions('unknown', true))).toBe('DeepSeek V4.1 Flash')
    expect(
      reportedMemberModel([
        {
          ...modelOptions('reported')[0]!,
          kind: {
            type: 'select',
            currentValue: 'unknown',
            choices: [{ value: 'unknown', label: 'unknown' }]
          }
        }
      ] as unknown as SessionOptionDescriptor[])
    ).toBeUndefined()
  })
})

describe('readBotGroupCompactions', () => {
  it('reads only explicit compaction notices and locates them after observable tool/reasoning steps', () => {
    const messages = [
      { id: 'r', role: 'reasoning', blocks: [{ type: 'text', text: 'thinking' }] },
      { id: 't', role: 'tool', blocks: [{ type: 'tool-call', name: 'Read', input: {} }] },
      {
        id: 'notice',
        role: 'assistant',
        blocks: [
          {
            type: 'text',
            presentation: 'compaction',
            text: 'Context compacted',
            compaction: { tokensBefore: 56800, tokensAfter: 21000 }
          }
        ]
      },
      { id: 'ordinary', role: 'assistant', blocks: [{ type: 'text', text: 'ordinary reply' }] }
    ] as unknown as NativeChatMessage[]
    const events = readBotGroupCompactions(messages)
    expect(events).toHaveLength(1)
    expect(events[0]).toMatchObject({
      key: 'notice:0',
      afterObservableSteps: 2,
      tokensBefore: 56800,
      tokensAfter: 21000,
      idle: false
    })
    expect(compactionSizeText(events[0]!)).toBe('56.8k → 21k tokens')
    expect(compactionSizeText({ tokensBefore: null, tokensAfter: null })).toBeNull()
  })
})

describe('member session snapshot', () => {
  it('carries provider-reported model, context occupancy, explicit compaction threshold and reset capability', () => {
    const usage = selectStructuredAgentContextUsage([], {
      used: {
        kind: 'report',
        model: 'deepseek-v4',
        usedTokens: 18600,
        windowTokens: 128000,
        percentage: 15,
        autoCompactAtTokens: 102400,
        categories: [],
        capturedAt: 1
      }
    })!
    const snapshot = buildBotGroupMemberSessionSnapshot({
      sessionId: 'bot-group-member-a',
      agent: 'dsh',
      status: 'ready',
      isWorking: false,
      optionSnapshot: modelOptions('reported'),
      contextUsage: usage,
      messages: [],
      conversationCommands: ['clear', 'compact'],
      busy: false
    })
    expect(snapshot).toMatchObject({
      modelLabel: 'DeepSeek V4.1 Flash',
      context: {
        usedTokens: 18600,
        windowTokens: 128000,
        percentage: 15,
        estimated: false,
        reportedModel: 'deepseek-v4',
        autoCompactAtTokens: 102400
      },
      canReset: true,
      busy: false
    })
    const noReport = buildBotGroupMemberSessionSnapshot({
      sessionId: 's2',
      agent: 'codex',
      status: 'ready',
      isWorking: false,
      optionSnapshot: modelOptions('unknown'),
      contextUsage: null,
      messages: [],
      busy: false
    })
    expect(noReport.modelLabel).toBeUndefined()
    expect(noReport.context).toBeNull()
    expect(noReport.context?.autoCompactAtTokens).toBeUndefined()
    expect(noReport.canReset).toBe(false)
    const unknownContext = selectStructuredAgentContextUsage([], {
      used: {
        kind: 'report',
        model: 'unknown',
        usedTokens: 10,
        windowTokens: 100,
        percentage: 10,
        categories: [],
        capturedAt: 1
      }
    })
    expect(
      buildBotGroupMemberSessionSnapshot({
        sessionId: 's3',
        agent: 'codex',
        status: 'ready',
        isWorking: false,
        optionSnapshot: [],
        contextUsage: unknownContext,
        messages: [],
        busy: false
      }).context?.reportedModel
    ).toBeUndefined()
  })
})

describe('explicit member context reset', () => {
  it('invokes a registered provider action only when the user calls reset', async () => {
    const action = vi.fn(async () => ({ accepted: true, error: null }))
    registerBotGroupMemberSessionAction('session-a', action)
    expect(action).not.toHaveBeenCalled()
    await expect(resetBotGroupMemberContext('session-a')).resolves.toEqual({
      accepted: true,
      error: null
    })
    expect(action).toHaveBeenCalledTimes(1)
    registerBotGroupMemberSessionAction('session-a', null)
    await expect(resetBotGroupMemberContext('session-a')).resolves.toMatchObject({
      accepted: false
    })
  })
})

describe('explicit per-member model selection', () => {
  it('exposes provider choices and invokes only the registered model setter', async () => {
    const options = modelOptions('reported').map((option) => ({
      ...option,
      settable: true,
      transport: 'agent-session'
    })) as SessionOptionDescriptor[]
    const snapshot = buildBotGroupMemberSessionSnapshot({
      sessionId: 'session-model',
      agent: 'dsh',
      status: 'ready',
      isWorking: false,
      optionSnapshot: options,
      contextUsage: null,
      messages: [],
      busy: false
    })
    const busySnapshot = buildBotGroupMemberSessionSnapshot({
      sessionId: 'session-model',
      agent: 'dsh',
      status: 'ready',
      isWorking: true,
      optionSnapshot: options,
      contextUsage: null,
      messages: [],
      busy: true
    })
    expect(busySnapshot.canSetModel).toBe(true)
    const withEffort = [
      ...options,
      {
        id: 'effort',
        settable: true,
        transport: 'agent-session',
        valueSource: 'reported',
        kind: {
          type: 'select',
          currentValue: 'high',
          choices: [
            { value: 'low', label: '低' },
            { value: 'high', label: '高' }
          ]
        }
      }
    ] as unknown as SessionOptionDescriptor[]
    const effortSnapshot = buildBotGroupMemberSessionSnapshot({
      sessionId: 'session-model',
      agent: 'dsh',
      status: 'ready',
      isWorking: false,
      optionSnapshot: withEffort,
      contextUsage: null,
      messages: [],
      busy: false
    })
    expect(effortSnapshot.effortChoices).toEqual([
      { value: 'low', label: '低' },
      { value: 'high', label: '高' }
    ])
    expect(effortSnapshot.selectedEffort).toBe('high')
    expect(snapshot).toMatchObject({
      modelChoices: [{ value: 'deepseek-v4', label: 'DeepSeek V4.1 Flash' }],
      selectedModel: 'deepseek-v4',
      canSetModel: true
    })
    const setter = vi.fn(async () => ({ accepted: true, error: null }))
    registerBotGroupMemberModelAction('session-model', setter)
    await expect(setBotGroupMemberModel('session-model', 'deepseek-v4')).resolves.toEqual({
      accepted: true,
      error: null
    })
    expect(setter).toHaveBeenCalledWith('model', 'deepseek-v4')
    await expect(setBotGroupMemberEffort('session-model', 'low')).resolves.toEqual({
      accepted: true,
      error: null
    })
    expect(setter).toHaveBeenLastCalledWith('effort', 'low')
    registerBotGroupMemberModelAction('session-model', null)
    await expect(setBotGroupMemberModel('session-model', 'deepseek-v4')).resolves.toMatchObject({
      accepted: false
    })
  })
})

describe('explicit per-member stop', () => {
  it('reports native stop availability and invokes only the registered stop action', async () => {
    const snapshot = buildBotGroupMemberSessionSnapshot({
      sessionId: 'session-stop',
      agent: 'dsh',
      status: 'ready',
      isWorking: true,
      optionSnapshot: [],
      contextUsage: null,
      messages: [],
      busy: true,
      canStop: true,
      stopPressed: false
    })
    expect(snapshot).toMatchObject({ canStop: true, stopPressed: false })
    const stop = vi.fn(async () => ({ accepted: true, error: null }))
    registerBotGroupMemberStopAction('session-stop', stop)
    await expect(stopBotGroupMemberSession('session-stop')).resolves.toEqual({
      accepted: true,
      error: null
    })
    expect(stop).toHaveBeenCalledTimes(1)
    registerBotGroupMemberStopAction('session-stop', null)
    await expect(stopBotGroupMemberSession('session-stop')).resolves.toMatchObject({
      accepted: false
    })
  })
})
