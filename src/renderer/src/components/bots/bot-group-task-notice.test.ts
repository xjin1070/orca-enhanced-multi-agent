import { describe, expect, it } from 'vitest'
import { botGroupTaskNoticeLabel } from './bot-group-task-notice'

describe('task notice recognition', () => {
  it('labels synthesized assignment, progress, decision and review reports without treating model turns as notices', () => {
    expect(botGroupTaskNoticeLabel('task-report:assigned:task-1:1')).toBe('任务派发')
    expect(botGroupTaskNoticeLabel('task-report:progress:task-1:2')).toBe('进度上报')
    expect(botGroupTaskNoticeLabel('task-decision:task-1:3')).toBe('验收决策')
    expect(botGroupTaskNoticeLabel('task-review:task-1:4')).toBe('验收提交')
    expect(botGroupTaskNoticeLabel('3a5b6c7d-real-model-turn')).toBeNull()
  })
})
