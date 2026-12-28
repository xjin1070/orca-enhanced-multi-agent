import { expect, it } from 'vitest'
import {
  setBotGroupLeadAgent,
  setBotGroupWorkflowMode,
  useBotGroupWorkflow,
  botGroupWorkflowState
} from './bot-group-workflow'
it('keeps the selected lead across mode switches until explicitly changed or cleared', () => {
  const id = 'lead-persist-room'
  setBotGroupWorkflowMode(id, 'lead', 'codex')
  setBotGroupWorkflowMode(id, 'claim')
  expect(botGroupWorkflowState(id).config).toMatchObject({ mode: 'claim', leadBotId: 'codex' })
  setBotGroupWorkflowMode(id, 'arena')
  expect(botGroupWorkflowState(id).config.leadBotId).toBe('codex')
  setBotGroupWorkflowMode(id, 'discuss')
  expect(botGroupWorkflowState(id).config.leadBotId).toBe('codex')
  setBotGroupWorkflowMode(id, 'strict', undefined)
  expect(botGroupWorkflowState(id).config).toMatchObject({ mode: 'strict', leadBotId: 'codex' })
  setBotGroupLeadAgent(id, 'ds')
  expect(botGroupWorkflowState(id).config.leadBotId).toBe('ds')
  setBotGroupWorkflowMode(id, 'claim')
  setBotGroupWorkflowMode(id, 'lead', undefined)
  expect(botGroupWorkflowState(id).config.leadBotId).toBe('ds')
  setBotGroupWorkflowMode(id, 'lead', null)
  expect(botGroupWorkflowState(id).config.leadBotId).toBeNull()
})
