import { defineMethod, InvalidArgumentError } from '../../core'
import { isBotGroupMemberSession } from '../../../../../shared/bots/groups/bot-group'
import {
  AgentListParams,
  AgentReadParams,
  AgentSendParams,
  AgentShowParams,
  AgentWaitParams
} from '../../../../../shared/rpc-contract/agent-conversation-params'
import type {
  AgentListResult,
  AgentReadResult,
  AgentSendResult,
  AgentShowResult,
  AgentWaitResult
} from '../../../../../shared/agent-conversations/agent-conversation-contracts'
import {
  agentConversationPlaces,
  projectAgentConversationList
} from '../../../agent-conversations/agent-conversation-list'
import { resolveAgentConversation } from '../../../agent-conversations/agent-conversation-address'
import { readAgentConversation } from '../../../agent-conversations/agent-conversation-read'
import { sendToAgentConversation } from '../../../agent-conversations/agent-conversation-send'
import { waitForAgentSend } from '../../../agent-conversations/agent-conversation-wait'

// Listing reads every workspace's open agents, so no workspace page may hide one.
const AGENT_LIST_WORKTREE_LIMIT = 10_000

/** A bot group seat gets its room history from the runtime, never another chat's transcript. */
function assertGroupSeatMayUseAgentCli(callerSessionId: string | undefined, action: string): void {
  if (!isBotGroupMemberSession(callerSessionId)) return
  throw new InvalidArgumentError(
    `Bot group seats cannot use agent ${action} across chats. Use the group room, tasks and cards APIs instead.`
  )
}

function assertGroupSeatOwnChat(
  callerSessionId: string | undefined,
  targetSessionId: string,
  action: string
): void {
  if (!isBotGroupMemberSession(callerSessionId)) return
  if (targetSessionId === callerSessionId) return
  throw new InvalidArgumentError(
    `Bot group seats cannot ${action} another chat. This seat may inspect only its own session.`
  )
}

/** `orca agent list/show/read/send/wait`: agents by their Orca session ID. Only `send` writes: one
 *  message into a chat, kept under its request ID; the rest never send to, start or wake an agent. */
export const AGENT_CONVERSATION_METHODS = [
  defineMethod({
    name: 'agent.list',
    permission: 'workspace',
    share: 'not-shared',
    // Agent ids, chat records and transcripts live on the host that runs the agent.
    callers: { phone: 'execution-host', teammate: { class: 'filtered', hostWindow: 'none' } },
    params: AgentListParams,
    handler: async (params, { runtime }): Promise<AgentListResult> => {
      assertGroupSeatMayUseAgentCli(params.callerSessionId, 'list')
      return projectAgentConversationList(
        await runtime.parts.overview.getWorktreePs(
          AGENT_LIST_WORKTREE_LIMIT,
          true,
          false,
          params.worktreeId,
          {
            agentInventory: true
          }
        ),
        params
      )
    }
  }),
  defineMethod({
    name: 'agent.show',
    permission: 'workspace',
    share: 'not-shared',
    callers: { phone: 'execution-host', teammate: 'refused' },
    params: AgentShowParams,
    handler: async (params, { runtime }): Promise<AgentShowResult> => {
      const resolved = await resolveAgentConversation(runtime, params.id)
      assertGroupSeatOwnChat(params.callerSessionId, resolved.orcaSessionId, 'inspect')
      return {
        orcaSessionId: resolved.orcaSessionId,
        kind: resolved.kind,
        places: await agentConversationPlaces(runtime, runtime.parts.sessions, resolved)
      }
    }
  }),
  defineMethod({
    name: 'agent.read',
    permission: 'workspace',
    share: 'not-shared',
    callers: { phone: 'execution-host', teammate: 'refused' },
    params: AgentReadParams,
    handler: async (params, ctx): Promise<AgentReadResult> => {
      const resolved = await resolveAgentConversation(ctx.runtime, params.id)
      assertGroupSeatOwnChat(params.callerSessionId, resolved.orcaSessionId, 'read')
      return readAgentConversation(ctx, resolved, params)
    }
  }),
  defineMethod({
    name: 'agent.send',
    permission: 'workspace',
    share: 'not-shared',
    callers: { phone: 'execution-host', teammate: 'refused' },
    params: AgentSendParams,
    handler: async (params, ctx): Promise<AgentSendResult> => {
      assertGroupSeatMayUseAgentCli(params.callerSessionId, 'send')
      return sendToAgentConversation(ctx, params)
    }
  }),
  defineMethod({
    name: 'agent.wait',
    permission: 'workspace',
    share: 'not-shared',
    callers: { phone: 'execution-host', teammate: 'refused' },
    params: AgentWaitParams,
    handler: async (params, ctx): Promise<AgentWaitResult> => {
      assertGroupSeatMayUseAgentCli(params.callerSessionId, 'wait')
      return waitForAgentSend(ctx, params)
    }
  })
]
