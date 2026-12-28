/** Server-synthesized task reports borrow the Bot identity but are not model turns. */
export function botGroupTaskNoticeLabel(operationId: string): string | null {
  if (operationId.startsWith('task-report:assigned:')) return '任务派发'
  if (operationId.startsWith('task-report:progress:')) return '进度上报'
  if (operationId.startsWith('task-decision:')) return '验收决策'
  if (operationId.startsWith('task-review:')) return '验收提交'
  return null
}
