import { describe, expect, it } from 'vitest'
import type { AgentChildWorkView } from '../../../../shared/agent-status/child-work/agent-status-child-work-view'
import type { StructuredAgentSubagentRoster } from '../../../../shared/agent-session/view/structured-agent-session-subagent-roster'
import { summarizeBotGroupChildWork } from './bot-group-child-work'

describe('group Agent child-work adapter', () => {
  it('returns nothing when the native session publishes neither child agents nor workflow runs', () => {
    expect(summarizeBotGroupChildWork({})).toBeUndefined()
    expect(
      summarizeBotGroupChildWork({
        backgroundTasks: { children: [], finishedRuns: [] },
        subagentRoster: new Map()
      })
    ).toBeUndefined()
  })

  it('summarizes native subagents and upstream workflow phases into stable card data', () => {
    const workflowView = {
      id: 'workflow-1',
      kind: 'workflow',
      name: '发布审查',
      state: 'working',
      membership: 'live',
      outcome: undefined,
      firstObservedAt: 1,
      observedAt: 2,
      stoppable: true,
      invocation: { invocationId: 'inv-1', generation: 1 },
      workflow: {
        phases: [
          { index: 0, title: '分析', total: 2, done: 1, failed: 0, queued: 0 },
          { index: 1, title: '验证', total: 1, done: 0, failed: 0, queued: 1 }
        ],
        agents: [
          { index: 0, label: '分析 A', phaseIndex: 0, state: 'done' },
          { index: 1, label: '分析 B', phaseIndex: 0, state: 'running' },
          { index: 2, label: '验证 A', phaseIndex: 1, state: 'queued' }
        ]
      }
    } as unknown as AgentChildWorkView
    const roster = new Map([
      ['one', { entry: { id: 'one', label: '架构审查', state: 'working', agentType: 'reviewer' } }],
      ['two', { entry: { id: 'two', label: '接口实现', state: 'completed' } }],
      ['three', { entry: { id: 'three', label: '回归测试', state: 'completed' } }],
      ['four', { entry: { id: 'four', label: '风险核查', state: 'failed' } }]
    ]) as unknown as StructuredAgentSubagentRoster
    const summary = summarizeBotGroupChildWork({
      backgroundTasks: { children: [workflowView], finishedRuns: [] },
      subagentRoster: roster
    })
    expect(summary?.subagents).toMatchObject({
      total: 4,
      working: 1,
      completed: 2,
      failed: 1,
      other: 0
    })
    expect(summary?.subagents.items[0]).toEqual({
      label: '架构审查',
      state: 'working',
      agentType: 'reviewer'
    })
    expect(summary?.workflows.items[0]).toMatchObject({
      id: 'workflow-1',
      name: '发布审查',
      state: 'running',
      done: 1,
      total: 3,
      running: 1,
      failed: 0,
      current: { position: 1, count: 2, title: '分析', done: 1, total: 2 }
    })
    expect(summary?.workflows.items[0]?.phases).toEqual([
      { title: '分析', state: 'running', done: 1, total: 2, failed: 0 },
      { title: '验证', state: 'queued', done: 0, total: 1, failed: 0 }
    ])
  })
})
