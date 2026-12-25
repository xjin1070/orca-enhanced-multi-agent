import { createContext, useContext } from 'react'
import type { BotGroupPromptTemplate } from '../../../../shared/bots/bot-group-collaboration'

export type GroupPromptTemplateSaveInput = {
  templateId?: string
  expectedRevision?: number
  title: string
  content: string
  tags: string[]
  pinned: boolean
}

export type GroupPromptTemplatesValue = {
  groupId: string
  templates: readonly BotGroupPromptTemplate[]
  /** False for ordinary members: templates stay visible and insertable, never editable. */
  canEdit: boolean
  save: (input: GroupPromptTemplateSaveInput) => Promise<boolean>
  remove: (templateId: string, expectedRevision: number) => Promise<boolean>
}

export const GroupPromptTemplatesContext = createContext<GroupPromptTemplatesValue | null>(null)

export function useGroupPromptTemplates(): GroupPromptTemplatesValue | null {
  return useContext(GroupPromptTemplatesContext)
}
