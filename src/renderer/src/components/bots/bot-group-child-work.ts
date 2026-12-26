import type { StructuredSessionBackgroundTasksView } from '../../../../shared/agent-session/view/structured-session-background-tasks-view'
import type { StructuredAgentSubagentRoster } from '../../../../shared/agent-session/view/structured-agent-session-subagent-roster'
import { workflowRunView } from '../../../../shared/agent-status/presentation/workflow-run-view'

export type BotGroupChildAgentSummary = {
  label: string
  state: string
  agentType?: string
}

export type BotGroupWorkflowPhaseSummary = {
  title: string
  state: string
  done: number
  total: number
  failed: number
}

export type BotGroupWorkflowSummary = {
  id: string
  name: string
  state: string
  done: number
  total: number
  running: number
  failed: number
  current?: {
    position: number
    count: number
    title: string
    done: number
    total: number
  }
  phases: BotGroupWorkflowPhaseSummary[]
}

export type BotGroupChildWorkSummary = {
  subagents: {
    total: number
    working: number
    completed: number
    failed: number
    other: number
    items: BotGroupChildAgentSummary[]
  }
  workflows: {
    total: number
    running: number
    done: number
    failed: number
    items: BotGroupWorkflowSummary[]
  }
}

const MAX_LISTED_CHILDREN = 24

/** Compact, provider-neutral view of upstream native-chat child agents and workflow runs. */
export function summarizeBotGroupChildWork(input: {
  backgroundTasks?: Pick<StructuredSessionBackgroundTasksView, 'children' | 'finishedRuns'>
  subagentRoster?: StructuredAgentSubagentRoster
}): BotGroupChildWorkSummary | undefined {
  const rosterEntries = input.subagentRoster
    ? [...input.subagentRoster.values()].map((entry) => entry.entry)
    : []
  const subagents = rosterEntries.map((entry) => ({
    label: entry.label,
    state: entry.state,
    ...(entry.agentType ? { agentType: entry.agentType } : {})
  }))
  const views = [
    ...(input.backgroundTasks?.children ?? []),
    ...(input.backgroundTasks?.finishedRuns ?? [])
  ]
  const workflows: BotGroupWorkflowSummary[] = []
  for (const view of views) {
    const run = workflowRunView(view)
    if (!run) continue
    workflows.push({
      id: view.id,
      name: view.name?.trim() || view.description?.trim() || '工作流',
      state: run.state,
      done: run.done,
      total: run.total,
      running: run.running,
      failed: run.failed,
      ...(run.current
        ? {
            current: {
              position: run.current.position,
              count: run.current.count,
              title: run.current.title,
              done: run.current.done,
              total: run.current.total
            }
          }
        : {}),
      phases: run.phases
        .filter((phase) => phase.index !== null)
        .map((phase) => ({
          title: phase.title || `阶段 ${(phase.index ?? 0) + 1}`,
          state: phase.state,
          done: phase.done,
          total: phase.total,
          failed: phase.failed
        }))
    })
  }
  if (subagents.length === 0 && workflows.length === 0) return undefined
  return {
    subagents: {
      total: subagents.length,
      working: subagents.filter((entry) => entry.state === 'working').length,
      completed: subagents.filter((entry) => entry.state === 'completed').length,
      failed: subagents.filter((entry) => entry.state === 'failed').length,
      other: subagents.filter((entry) => !['working', 'completed', 'failed'].includes(entry.state))
        .length,
      items: subagents.slice(0, MAX_LISTED_CHILDREN)
    },
    workflows: {
      total: workflows.length,
      running: workflows.filter((entry) => entry.state === 'running').length,
      done: workflows.filter((entry) => entry.state === 'done').length,
      failed: workflows.filter((entry) => entry.state === 'failed').length,
      items: workflows.slice(0, MAX_LISTED_CHILDREN)
    }
  }
}
