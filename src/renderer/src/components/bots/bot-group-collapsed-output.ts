import { useCallback, useState } from 'react'

// Per-renderer-session presentation state. It is intentionally not persisted to the Bot database:
// re-opening the app shows finished replies expanded again.
const collapsedOutputs = new Set<string>()

export function isBotGroupOutputCollapsed(operationId: string): boolean {
  return collapsedOutputs.has(operationId)
}

export function setBotGroupOutputCollapsed(operationId: string, collapsed: boolean): void {
  if (collapsed) collapsedOutputs.add(operationId)
  else collapsedOutputs.delete(operationId)
}

export function resetBotGroupCollapsedOutputs(): void {
  collapsedOutputs.clear()
}

/** Survives virtualization unmount/remount within this renderer via the module-level Set. */
export function useBotGroupOutputCollapsed(operationId: string): readonly [boolean, () => void] {
  const [collapsed, setCollapsed] = useState(() => isBotGroupOutputCollapsed(operationId))
  const toggle = useCallback(() => {
    setCollapsed((current) => {
      const next = !current
      setBotGroupOutputCollapsed(operationId, next)
      return next
    })
  }, [operationId])
  return [collapsed, toggle] as const
}
