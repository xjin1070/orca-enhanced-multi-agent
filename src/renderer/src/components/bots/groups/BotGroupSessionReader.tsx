import { memo, startTransition, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { RuntimeClientTarget } from '../../../../../shared/remote-runtime/host-catalog/runtime-client-target'
import { useStructuredAgentSession } from '../../native-chat/session/structured/use-structured-agent-session'
import { useNativeChatAsyncQuestions } from '../../native-chat/prompts/use-native-chat-async-questions'
import { useStructuredAgentSessionAsyncQuestionSkip } from '../../native-chat/prompts/use-structured-agent-session-async-question-skip'
import {
  NativeChatAsyncQuestionAnnouncement,
  structuredAsyncQuestionSource
} from '../../native-chat/prompts/NativeChatStructuredAsyncQuestion'
import { chatPaneKey } from '../../../../../shared/agent-session/view/structured-agent-session-projection'
import type { QueuedMessageCard } from '../../../../../shared/agent-session/view/structured-agent-session-queued-cards'
import type { AskPrompt } from '../../../../../shared/native-chat/input/questions/native-chat-ask-types'
import {
  structuredAgentSessionHostExecutionArgs,
  useStructuredAgentSessionHostExecution
} from '@/components/native-chat/session/status/structured-agent-session-status-hooks'
import {
  createBotGroupJournalIndexer,
  type BotGroupLiveReader,
  type BotGroupTurn
} from '../../../../../shared/bots/groups/bot-group'
import { rowsBesideStreamedText } from '../../../../../shared/agent-session/view/structured-agent-session-streamed-text-rows'
import { structuredAgentTurnAnchors } from '../../../../../shared/native-chat/transcript/turns/native-chat-turn-membership'
import { useBotGroupSessionHistoryPaging } from './use-bot-group-session-history-paging'
import { summarizeBotGroupChildWork } from '../bot-group-child-work'
import {
  buildBotGroupMemberSessionSnapshot,
  clearBotGroupMemberSession,
  publishBotGroupMemberSession,
  registerBotGroupMemberSessionAction,
  registerBotGroupMemberModelAction,
  registerBotGroupMemberStopAction
} from '../bot-group-member-session'

/** The question a member asked without stopping, as its own chat would show it. */
export type BotGroupMemberAsyncQuestion = {
  prompt: AskPrompt
  dismiss: () => void
  ownerKey: string
  answerPending: boolean
}

export type BotGroupSession = ReturnType<typeof useStructuredAgentSession> & {
  agent: string
  groupTurnItems: BotGroupLiveReader
  asyncQuestion: BotGroupMemberAsyncQuestion | null
  /** What still queues a posted answer: the member's queue cards and the steers its host holds. */
  answerCards: readonly Pick<QueuedMessageCard, 'messageId' | 'hold'>[]
}

export function useBotGroupSessions(): {
  sessions: ReadonlyMap<string, BotGroupSession>
  report: (sessionId: string, session: BotGroupSession | null) => void
} {
  const [sessions, setSessions] = useState<ReadonlyMap<string, BotGroupSession>>(() => new Map())
  const mountedRef = useRef(true)
  const [pending] = useState(() => new Map<string, BotGroupSession | null>())
  const flushScheduledRef = useRef(false)
  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
      pending.clear()
    }
  }, [pending])
  const report = useCallback(
    (sessionId: string, session: BotGroupSession | null) => {
      pending.set(sessionId, session)
      if (flushScheduledRef.current) {
        return
      }
      flushScheduledRef.current = true
      // Coalesce reader fan-in outside passive effects and off DefaultLane so staggered SyncLane updates across many bots cannot trip React #185.
      queueMicrotask(() => {
        flushScheduledRef.current = false
        if (!mountedRef.current || pending.size === 0) {
          return
        }
        const batch = [...pending.entries()]
        pending.clear()
        startTransition(() =>
          setSessions((current) => {
            let next: Map<string, BotGroupSession> | null = null
            for (const [id, value] of batch) {
              if (value ? current.get(id) === value : !current.has(id)) {
                continue
              }
              if (next === null) {
                next = new Map(current)
              }
              if (value) {
                next.set(id, value)
              } else {
                next.delete(id)
              }
            }
            return next ?? current
          })
        )
      })
    },
    [pending]
  )
  return { sessions, report }
}

export const BotGroupSessionReader = memo(function BotGroupSessionReader({
  target,
  turn,
  visible,
  report
}: {
  /** The group's host, which runs its members' sessions. */
  target: RuntimeClientTarget
  turn: Pick<BotGroupTurn, 'sessionId' | 'agent'> & {
    operationIds: readonly string[]
    /** The room's person posts, whose steer into a turn a person's post opened takes its reply. */
    personOperationIds?: ReadonlySet<string>
  }
  chosen?: boolean
  visible: boolean
  report: (sessionId: string, session: BotGroupSession | null) => void
}): React.JSX.Element {
  const hostExecution = useStructuredAgentSessionHostExecution(turn.sessionId, target)
  const activeAgent = hostExecution.agent ?? turn.agent
  const controller = useStructuredAgentSession({
    sessionId: turn.sessionId,
    agent: activeAgent,
    target,
    isVisible: visible,
    readRailOutline: false,
    // PoC observability: every member must report its own model/commands, not only the reply recipient.
    readComposerOptions: true,
    queueFollowUps: true,
    ...structuredAgentSessionHostExecutionArgs(hostExecution)
  })
  const structure = rowsBesideStreamedText(controller.journalItems)
  const turnAnchors = useMemo(
    () => structuredAgentTurnAnchors(structure, controller.submissions),
    [structure, controller.submissions]
  )
  const indexJournal = useMemo(() => createBotGroupJournalIndexer(), [])
  const persons = turn.personOperationIds
  const takesOver = useMemo(
    () => (persons ? (operationId: string) => persons.has(operationId) : undefined),
    [persons]
  )
  const journal = useMemo(
    () =>
      indexJournal(
        { items: controller.journalItems, submissions: controller.submissions },
        turn.operationIds,
        turnAnchors,
        takesOver
      ),
    [
      indexJournal,
      controller.journalItems,
      controller.submissions,
      turn.operationIds,
      turnAnchors,
      takesOver
    ]
  )
  useBotGroupSessionHistoryPaging({
    target,
    sessionId: turn.sessionId,
    operationIds: turn.operationIds,
    visible,
    epoch: controller.epoch,
    readCurrent: controller.readCurrent,
    hasOlder: controller.hasOlder,
    loadingOlder: controller.loadingOlder,
    olderHistoryGeneration: controller.olderHistoryGeneration,
    journal,
    oldestSequence: controller.journalItems[0]?.sequence ?? null,
    holdsQueuedMessage: controller.queuedMessages.holds,
    loadOlder: controller.loadOlder,
    retainHistory: controller.retainHistory,
    trimHistory: controller.trimHistory
  })
  const { asyncQuestion, answerCards, announcement } = useMemberAsyncQuestion(
    target,
    turn.sessionId,
    activeAgent,
    controller
  )
  const session = useMemo(
    () => ({
      ...controller,
      agent: activeAgent,
      groupTurnItems: journal,
      asyncQuestion,
      answerCards
    }),
    [controller, activeAgent, journal, asyncQuestion, answerCards]
  )
  useEffect(() => {
    report(turn.sessionId, session)
  }, [turn.sessionId, report, session])
  useEffect(() => () => report(turn.sessionId, null), [turn.sessionId, report])
  const memberSession = useMemo(
    () =>
      buildBotGroupMemberSessionSnapshot({
        sessionId: turn.sessionId,
        agent: activeAgent,
        status: controller.status,
        isWorking: controller.isWorking,
        optionSnapshot: controller.optionSnapshot,
        contextUsage: controller.contextUsage,
        messages: controller.messages,
        conversationCommands: controller.conversationCommands,
        canStop: controller.canStop,
        stopPressed: controller.stopPressed,
        childWork: summarizeBotGroupChildWork({
          backgroundTasks: controller.backgroundTasks,
          subagentRoster: controller.subagentRoster
        }),
        // Guard only reset while a native turn is actually stoppable/in flight. Pending prompts,
        // queued cards and residual send bookkeeping can outlive an idle session or a restart;
        // treating those as busy locked reset forever. The native /clear handler still validates.
        busy: controller.canStop || controller.stopPressed
      }),
    [
      turn.sessionId,
      activeAgent,
      controller.status,
      controller.isWorking,
      controller.optionSnapshot,
      controller.contextUsage,
      controller.messages,
      controller.conversationCommands,
      controller.pending.length,
      controller.prompts.length,
      controller.queuedMessages.cards.length
    ]
  )
  useEffect(() => {
    publishBotGroupMemberSession(memberSession)
  }, [memberSession])
  useEffect(() => () => clearBotGroupMemberSession(turn.sessionId), [turn.sessionId])
  useEffect(() => {
    registerBotGroupMemberSessionAction(turn.sessionId, () =>
      controller.runConversationCommand('clear')
    )
    return () => registerBotGroupMemberSessionAction(turn.sessionId, null)
  }, [turn.sessionId, controller.runConversationCommand])
  useEffect(() => {
    registerBotGroupMemberModelAction(turn.sessionId, async (optionId, value) => {
      try {
        await controller.setStructuredOption(optionId, value)
        return { accepted: true, error: null }
      } catch (error) {
        return { accepted: false, error: error instanceof Error ? error.message : '切换模型失败。' }
      }
    })
    return () => registerBotGroupMemberModelAction(turn.sessionId, null)
  }, [turn.sessionId, controller.setStructuredOption])
  useEffect(() => {
    registerBotGroupMemberStopAction(turn.sessionId, async () => {
      try {
        await controller.stop()
        return { accepted: true, error: null }
      } catch (error) {
        return {
          accepted: false,
          error: error instanceof Error ? error.message : '停止失败，请重试。'
        }
      }
    })
    return () => registerBotGroupMemberStopAction(turn.sessionId, null)
  }, [turn.sessionId, controller.stop])
  return <NativeChatAsyncQuestionAnnouncement announcement={announcement} />
})

/** Reads a member's async question with the inputs its own chat pane uses. */
function useMemberAsyncQuestion(
  target: RuntimeClientTarget,
  sessionId: string,
  agent: string,
  controller: Pick<
    ReturnType<typeof useStructuredAgentSession>,
    'epoch' | 'messages' | 'prompts' | 'queuedMessages' | 'status'
  >
): Pick<BotGroupSession, 'asyncQuestion' | 'answerCards'> &
  Pick<ReturnType<typeof useNativeChatAsyncQuestions>, 'announcement'> {
  const skip = useStructuredAgentSessionAsyncQuestionSkip(target, sessionId)
  const { epoch } = controller
  const paneKey = chatPaneKey(sessionId)
  const { sourceKey, sourceScope } = useMemo(
    () => structuredAsyncQuestionSource(target, agent, sessionId, epoch),
    [target, agent, sessionId, epoch]
  )
  const queuedCards = controller.queuedMessages.cards
  const queuedTexts = useMemo(() => queuedCards.map((card) => card.text), [queuedCards])
  const { prompt, announcement, dismiss, ownerKey, answerPending, heldSteers } =
    useNativeChatAsyncQuestions({
      paneKey,
      sourceKey,
      sourceScope,
      viewKey: paneKey,
      messages: controller.messages,
      settled: controller.status === 'ready' && controller.prompts.length === 0,
      queuedTexts,
      skip
    })
  const asyncQuestion = useMemo(
    () => (prompt ? { prompt, dismiss, ownerKey, answerPending } : null),
    [prompt, dismiss, ownerKey, answerPending]
  )
  const answerCards = useMemo(
    () => (heldSteers.length > 0 ? [...queuedCards, ...heldSteers] : queuedCards),
    [queuedCards, heldSteers]
  )
  return { asyncQuestion, answerCards, announcement }
}
