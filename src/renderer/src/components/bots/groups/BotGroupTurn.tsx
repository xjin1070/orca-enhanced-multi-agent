import { useUiLanguageRevision } from '@/i18n/use-ui-language-revision'
import type { ExecutionHostId } from '../../../../../shared/execution-host/execution-host'
import { useTranslate } from '@/i18n/use-translate'
import { memo, useCallback, useMemo, useRef } from 'react'
import { cn } from '@/lib/class-names'
import { flashBotGroupTurn, useBotGroupTurnHighlight } from '../bot-group-turn-highlight'
import { useBotGroupTurnRows } from './use-bot-group-turn-rows'
import { createNativeChatMessageListProjection } from '../../native-chat/conversation/projection/native-chat-message-list-projection'
import { ChevronDown, ChevronUp, Reply, Square } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { NativeChatWorkingStatus } from '../../native-chat/conversation/turns/NativeChatWorkingStatus'
import type { NativeChatTranscriptRowContext } from '../../native-chat/messages/rows/NativeChatTranscriptRow'
import { NativeChatTranscriptRowStack } from '../../native-chat/viewport/virtualization/NativeChatTranscriptItems'
import { desktopStructuredTranscript } from '@/runtime/native-chat/session-read/structured-agent-session-message-projection'
import { createBotGroupTurnSlots } from './bot-group-turn-slots'
import { buildNativeChatTranscriptSlots } from '../../native-chat/conversation/slots/native-chat-transcript-slots'
import { useNativeChatSubagentView } from '../../native-chat/subagents/use-native-chat-subagent-scope'
import {
  closeNativeChatSubagentOnEscape,
  noteNativeChatSubagentParent,
  openNativeChatSubagent,
  useNativeChatOpenSubagent,
  type NativeChatSubagentView
} from '@/lib/agent-session/navigation/native-chat-open-subagent'
import { useBotAvatarLook } from '../avatars/bot-avatar-image'
import { botFallback } from '../../../../../shared/bots/avatars/bot-avatar-fallback'
import {
  botGroupSavedTurnNoReplyKind,
  botGroupSavedTurnStatus,
  botGroupTurnHasSavedEnd,
  readBotGroupDisplayTurn,
  type BotGroupMessage,
  type BotGroupTurn as Turn,
  withBotGroupTurnAnswer
} from '../../../../../shared/bots/groups/bot-group'
import type { BotGroupSession } from './BotGroupSessionReader'
import type { NativeChatTurnStatus } from '../../../../../shared/native-chat/transcript/turns/native-chat-turn-status'

import { BotGroupTranscriptOwner, type useBotGroupFileContexts } from './BotGroupTranscriptOwner'
import {
  useNativeChatExplicitFileOpener,
  useNativeChatFileLinkClick
} from '../../native-chat/links/actions/use-native-chat-file-link-click'
import { useRecheckNativeChatFileLinksWhenSettled } from '../../native-chat/links/actions/use-native-chat-file-link-existence'
import { NativeChatLinkProviders } from '../../native-chat/links/actions/NativeChatLinkProviders'
import { NativeChatBotAnswerContext } from '../../native-chat/messages/rows/native-chat-bot-answer-context'
import { NativeChatReplyBotContext } from '../../native-chat/composer/reply/native-chat-reply-context'
import type { CommentMarkdownLinkClickHandler } from '@/components/comment-markdown/comment-markdown-element-renderers'
import { routeNativeChatHref } from '../../../../../shared/native-chat/file-access/native-chat-href-routing'
import type { BotGroupRoomLinks } from './use-bot-group-room-links'
import { type BotGroupTranscriptRows, useBotGroupTranscriptRows } from './bot-group-transcript-rows'
import { botCodedText } from '../../../../../shared/bots/core/bot-failure-copy'
import { isQuietBotGroupWake } from '../../../../../shared/bots/groups/bot-group-quiet-wake'
import { botGroupNoReplyLabel } from './bot-group-no-reply-label'
import { NativeChatHarnessSwitchedRow } from '../../native-chat/messages/notices/NativeChatHarnessSwitchedRow'
import { BotGroupLimitLine } from './BotGroupLimitLine'
import { BotGroupPeerRequestLine } from './BotGroupPeerRequestLine'
import { BotGroupTracePanel } from '../BotGroupTracePanel'
import { useBotGroupTraceMode } from '../bot-group-trace-mode'
import { BotGroupCollapsedOutput } from '../BotGroupCollapsedOutput'
import { useBotGroupOutputCollapsed } from '../bot-group-collapsed-output'
import { summarizeBotGroupOutput } from '../bot-group-output-summary'
import { humanizeBotFileSizeMessages } from '../bot-readable-file-sizes'
import { readBotGroupCompactions } from '../bot-group-compaction'
import { extractBotOutputFiles, resolveBotOutputFilesWithToolPaths } from '../bot-output-files'
import { BotGroupOutputFiles } from '../BotGroupOutputFiles'
import { botGroupTaskNoticeLabel } from '../bot-group-task-notice'
const noItems: never[] = []

type BotGroupTurnProps = {
  /** The group's host, which runs its members. */
  hostId: ExecutionHostId
  groupId?: string
  threadId?: string
  turn: Turn
  line?: BotGroupMessage
  /** Creation time of the bot reply message that holds this turn. */
  postedAt?: number
  detached?: true
  files: ReturnType<typeof useBotGroupFileContexts> extends Map<string, infer Context>
    ? Context | null
    : never
  roomLinks: BotGroupRoomLinks
  roomRows: BotGroupTranscriptRows
  tabId: string
  isVisible: boolean
  onStop: (botId: string) => void
  onReply: (botId: string) => void
  scrollMessageToTop: (element: HTMLElement) => void
  onReferenceFile?: (path: string) => boolean
}

// The session changes with every delta. The journal keeps each unchanged reply's rows stable.
export const BotGroupTurn = memo(function BotGroupTurn({
  turn: savedTurn,
  session,
  ...props
}: BotGroupTurnProps & { session?: BotGroupSession }) {
  const readTurn = session?.groupTurnItems
  const display = useMemo(() => readBotGroupDisplayTurn(savedTurn, readTurn), [savedTurn, readTurn])
  return (
    <BotGroupTurnContent
      {...props}
      {...display}
      submissions={session?.submissions ?? noItems}
      queued={session?.queuedMessages.holds(display.turn.operationId)}
      roster={session?.subagentRoster}
      actionablePromptIds={session?.hostWork?.actionablePromptIds}
    />
  )
})

const BotGroupTurnContent = memo(function BotGroupTurnContent({
  hostId,
  groupId,
  threadId,
  turn,
  line,
  postedAt,
  detached,
  journalItems,
  openerKeepsTurn,
  workingElsewhere,
  submissions,
  queued,
  roster,
  actionablePromptIds,
  onStop,
  onReply,
  scrollMessageToTop,
  onReferenceFile,
  files,
  roomLinks,
  roomRows,
  tabId,
  isVisible
}: BotGroupTurnProps &
  ReturnType<typeof readBotGroupDisplayTurn> & {
    submissions: BotGroupSession['submissions']
    queued?: boolean
    roster?: BotGroupSession['subagentRoster']
    actionablePromptIds: NativeChatTranscriptRowContext['actionablePromptIds']
  }): React.JSX.Element | null {
  const t = useTranslate()
  useUiLanguageRevision()
  const turnHighlighted = useBotGroupTurnHighlight(turn.operationId)
  const traceMode = useBotGroupTraceMode()
  const [outputCollapsed, toggleOutputCollapsed] = useBotGroupOutputCollapsed(turn.operationId)
  const bot = useMemo(
    () => ({
      hostId,
      id: turn.botId,
      name: turn.botName,
      avatar: turn.avatar,
      avatarColor: turn.avatarColor,
      avatarOutfit: turn.avatarOutfit
    }),
    [hostId, turn.botId, turn.botName, turn.avatar, turn.avatarColor, turn.avatarOutfit]
  )
  const { src, outfit } = useBotAvatarLook(bot)
  const replyBot = useMemo(
    () => ({ botId: turn.botId, botName: turn.botName }),
    [turn.botId, turn.botName]
  )
  const { items, agentSwitch, expanded, toggleExpanded } = useBotGroupTurnRows({
    hostId,
    groupId,
    threadId,
    operationId: turn.operationId,
    hasFrozenItems: turn.frozenItems !== undefined,
    journalItems,
    forceExpanded: traceMode === 'detailed'
  })
  const canHide = Boolean(line || detached)
  const quiet = useMemo(
    () => canHide && isQuietBotGroupWake(turn, items, detached),
    [canHide, turn, items, detached]
  )
  const canonical = items.find((item) => item.body.kind === 'turn')
  const lifecycle = canonical?.body.kind === 'turn' ? canonical.body : null
  const settledLifecycle = lifecycle && lifecycle.state !== 'running' ? lifecycle : null
  const submission = submissions.find(
    (item) => item.clientMessageId === turn.operationId || item.queuedMessageId === turn.operationId
  )
  const finished = botGroupTurnHasSavedEnd(turn)
  const working = !finished && !turn.revoked && lifecycle?.state === 'running'
  const rejection =
    (turn.error === undefined ? null : botCodedText(turn.error, turn.failure, t)) ??
    (submission?.dispatchState === 'rejected' ? submission.reason : null)
  const savedStatus = !settledLifecycle && !rejection ? botGroupSavedTurnStatus(turn) : null
  const savedEnded = savedStatus !== null && 'ended' in savedStatus
  // These rows are durable task notices, not model turns: they have no reasoning or tool journal.
  const noticeLabel = botGroupTaskNoticeLabel(turn.operationId)
  const lifecycleCompletedAt =
    settledLifecycle?.completedAt ??
    (settledLifecycle?.durationMs !== undefined && settledLifecycle.startedAt !== undefined
      ? settledLifecycle.startedAt + settledLifecycle.durationMs
      : undefined)
  const replySettled =
    noticeLabel !== null ||
    savedEnded ||
    settledLifecycle !== null ||
    finished ||
    rejection !== null
  const replyAt = replySettled ? (lifecycleCompletedAt ?? postedAt ?? null) : null
  const status = useMemo<NativeChatTurnStatus>(
    () =>
      settledLifecycle
        ? {
            thinking: false,
            startedAt: settledLifecycle.startedAt ?? null,
            workedSeconds:
              (settledLifecycle.durationMs ??
                (settledLifecycle.completedAt !== undefined &&
                settledLifecycle.startedAt !== undefined
                  ? settledLifecycle.completedAt - settledLifecycle.startedAt
                  : 0)) / 1000,
            verdict: settledLifecycle.outcome
          }
        : savedStatus && 'workedSeconds' in savedStatus
          ? {
              thinking: false,
              startedAt: null,
              workedSeconds: savedStatus.workedSeconds,
              verdict: savedStatus.verdict
            }
          : {
              thinking: false,
              startedAt: lifecycle?.startedAt ?? null,
              workedSeconds: null,
              verdict: lifecycle?.outcome
            },
    [lifecycle, savedStatus, settledLifecycle]
  )
  const projection = useMemo(() => desktopStructuredTranscript.transcript(items), [items])
  const project = useMemo(() => createNativeChatMessageListProjection(), [])
  const projected = useMemo(
    () => project(projection.messages, { items, submissions }),
    [project, projection.messages, items, submissions]
  )
  const messages = useMemo(
    () =>
      withBotGroupTurnAnswer(
        projected.conversation.filter((message) => message.role !== 'user'),
        { operationId: turn.operationId, answer: turn.answer, reply: turn.reply }
      ),
    [projected.conversation, turn.operationId, turn.answer, turn.reply]
  )
  // Each room turn opens its subagents in place, as a chat pane does, keyed to this turn.
  const turnSectionRef = useRef<HTMLElement | null>(null)
  const subagentKey = `bot-group-turn:${turn.operationId}`
  const openId = useNativeChatOpenSubagent(subagentKey)?.agentId ?? null
  const subagentView = useMemo<NativeChatSubagentView>(
    () => ({
      agentId: openId,
      open: (agentId) => openNativeChatSubagent(subagentKey, agentId),
      noteParent: (parentId) =>
        openId === null ? undefined : noteNativeChatSubagentParent(subagentKey, openId, parentId)
    }),
    [openId, subagentKey]
  )
  const scope = useNativeChatSubagentView({
    view: subagentView,
    conversation: messages,
    subagentRows: projected.subagentRows,
    roster,
    journalItems: items,
    isWorking: working
  })
  useBotGroupTranscriptRows(roomRows, turn.operationId, quiet ? noItems : scope.messages, replyBot)
  const subagentOpen = scope.agentId !== null
  const scopeMessages = scope.messages
  // Readable file sizes are a display-only projection; stored replies and summaries keep raw bytes.
  const displayMessages = useMemo(() => humanizeBotFileSizeMessages(scopeMessages), [scopeMessages])
  const subagentHeads = scope.heads
  const expandedKeys = useMemo(
    () => (expanded ? new Set([turn.operationId]) : new Set<string>()),
    [expanded, turn.operationId]
  )
  const slots = useMemo(
    () =>
      buildNativeChatTranscriptSlots({
        messages: displayMessages,
        // A subagent's own rows sit in no turn of the room's.
        turnKeys: displayMessages.map(() => (subagentOpen ? undefined : turn.operationId)),
        liveTurnKey: working && !subagentOpen ? turn.operationId : undefined,
        receipts: projection.receipts,
        turnStatuses: {
          active: working && !subagentOpen ? status : null,
          completedByTurn: working || subagentOpen ? {} : { [turn.operationId]: status }
        },
        expandedTurnKeys: expandedKeys,
        turnDiffs: new Map(),
        isWorking: scope.working,
        lifecycleWorking: scope.working,
        subagentHeads,
        botAnswers: true
      }),
    [
      displayMessages,
      subagentOpen,
      turn.operationId,
      working,
      projection.receipts,
      status,
      expandedKeys,
      scope.working,
      subagentHeads
    ]
  )
  const projectRows = useMemo(() => createBotGroupTurnSlots(), [])
  const rows = useMemo(() => projectRows(slots), [projectRows, slots])
  const canCollapseOutput = rows.length > 0
  const compactions = useMemo(() => readBotGroupCompactions(messages), [messages])
  const outputFiles = useMemo(
    () =>
      resolveBotOutputFilesWithToolPaths(
        extractBotOutputFiles(messages, turn.reply ?? turn.answer ?? ''),
        messages
      ),
    [messages, turn.reply, turn.answer]
  )
  const outputSummary = useMemo(
    () => ({
      ...summarizeBotGroupOutput(messages, turn.reply ?? turn.answer ?? ''),
      files: outputFiles.length
    }),
    [messages, turn.reply, turn.answer, outputFiles.length]
  )
  useRecheckNativeChatFileLinksWhenSettled(files?.existence ?? null, working)
  const openFileLink = useNativeChatFileLinkClick(
    files?.fileLinkContext ?? null,
    roomLinks.request,
    roomLinks.rootRef
  )
  const openFile = useNativeChatExplicitFileOpener(files?.fileLinkContext ?? null)
  // A member's file paths resolve in its own folder; web links open from the room's tab.
  const onLinkClick = useCallback<CommentMarkdownLinkClickHandler>(
    (event, href) =>
      (routeNativeChatHref(href).kind === 'file' ? openFileLink : roomLinks.onLinkClick)?.(
        event,
        href
      ),
    [openFileLink, roomLinks.onLinkClick]
  )
  const context: NativeChatTranscriptRowContext = {
    runtimeContext: files?.runtimeContext,
    expandSignal: false,
    revealedDiff: null,
    taskListPredecessors: new Map(),
    expandedTurnIds: expandedKeys,
    onToggleExpandedTurn: toggleExpanded,
    onOpenSubagent: scope.open,
    onScrollMessageToTop: scrollMessageToTop,
    onRevealDiff: () => {},
    actionablePromptIds
  }
  const waiting = !finished && !lifecycle && !rejection
  const membershipEnded = !finished && turn.revoked && lifecycle?.state !== 'completed'
  const pendingLabel = membershipEnded
    ? t('bots.groups.memberRemoved', 'Member removed')
    : waiting
      ? queued
        ? t('components.native-chat.queuedMessages.queued', 'Queued')
        : submission?.dispatchState === 'unknown'
          ? t('bots.groups.deliveryUnconfirmed', 'Delivery unconfirmed')
          : submission?.handoverRecorded && !submission.handedOverAt
            ? t('components.native-chat.queuedMessages.queued', 'Queued')
            : t('bots.groups.starting', 'Starting…')
      : rejection
        ? t('bots.groups.notStarted', 'Not started')
        : savedEnded
          ? t('components.agentChildRow.ended', 'Ended')
          : undefined
  const noReplyKind =
    (!settledLifecycle || turn.continuedBy !== undefined) && !rejection && messages.length === 0
      ? botGroupSavedTurnNoReplyKind(turn)
      : null
  const noReplyLabel = botGroupNoReplyLabel(noReplyKind, t)
  if (quiet) {
    return agentSwitch && <NativeChatHarnessSwitchedRow look={agentSwitch} />
  }
  if (openerKeepsTurn && (!working || workingElsewhere)) {
    return line ? <BotGroupPeerRequestLine message={line} /> : null
  }
  return (
    <BotGroupTranscriptOwner
      context={files}
      sessionId={turn.sessionId}
      tabId={tabId}
      isVisible={isVisible}
    >
      {line ? <BotGroupPeerRequestLine message={line} /> : null}
      {agentSwitch ? <NativeChatHarnessSwitchedRow look={agentSwitch} /> : null}
      <NativeChatLinkProviders links={{ onLinkClick, openFile }}>
        <section
          ref={turnSectionRef}
          data-group-turn={turn.operationId}
          data-group-bot={turn.botId}
          className={cn(
            'space-y-4 rounded-lg transition-[outline-color,background-color] duration-500',
            turnHighlighted
              ? 'bg-amber-500/[0.055] outline-2 outline-offset-2 outline-amber-400/75'
              : 'outline-2 outline-offset-2 outline-transparent'
          )}
          onKeyDown={(event) => closeNativeChatSubagentOnEscape(event, subagentKey)}
        >
          <NativeChatWorkingStatus
            bot={{ name: turn.botName, src, outfit, fallback: botFallback(bot), showName: true }}
            {...status}
            replyAt={replyAt}
            pendingLabel={noticeLabel ?? pendingLabel}
            workedSeconds={
              noticeLabel !== null
                ? null
                : membershipEnded || waiting || rejection || savedEnded
                  ? 0
                  : status.workedSeconds
            }
            expanded={noticeLabel !== null ? false : expanded}
            onToggleExpanded={
              noticeLabel !== null
                ? undefined
                : lifecycle || savedStatus || (turn.revoked && groupId)
                  ? toggleExpanded
                  : undefined
            }
            actions={
              <>
                {!turn.revoked && !rejection && (working || waiting) ? (
                  <Button
                    variant="ghost"
                    size="icon-xs"
                    aria-label={t('bots.groups.stopValue', 'Stop {{value0}}', {
                      value0: turn.botName
                    })}
                    onClick={() => onStop(turn.botId)}
                  >
                    <Square className="size-3" />
                  </Button>
                ) : null}
                {canCollapseOutput ? (
                  <Button
                    variant="ghost"
                    size="icon-xs"
                    aria-label={
                      outputCollapsed
                        ? `展开 ${turn.botName} 的输出`
                        : `收起 ${turn.botName} 的输出`
                    }
                    title={outputCollapsed ? '展开完整输出' : '收起输出'}
                    aria-expanded={!outputCollapsed}
                    data-bot-tour="collapse-toggle"
                    onClick={toggleOutputCollapsed}
                  >
                    {outputCollapsed ? (
                      <ChevronDown className="size-3.5" />
                    ) : (
                      <ChevronUp className="size-3.5" />
                    )}
                  </Button>
                ) : null}
                <Button
                  variant="ghost"
                  size="icon-xs"
                  aria-label={t('bots.groups.replyToValue', 'Reply to {{value0}}', {
                    value0: turn.botName
                  })}
                  onClick={() => onReply(turn.botId)}
                >
                  <Reply className="size-3.5" />
                </Button>
              </>
            }
          />
          {rejection ? (
            <p role="alert" className="text-sm text-chat-warning [overflow-wrap:anywhere]">
              {rejection}
            </p>
          ) : null}
          {noReplyLabel ? (
            <p className="text-sm text-chat-foreground-faint">{noReplyLabel}</p>
          ) : null}
          {outputCollapsed && canCollapseOutput ? (
            <BotGroupCollapsedOutput
              botName={turn.botName}
              summary={outputSummary}
              onExpand={toggleOutputCollapsed}
            />
          ) : (
            <>
              <BotGroupTracePanel items={items} compactions={compactions} />
              {scope.bar}
              {scope.lead}
              <NativeChatBotAnswerContext value>
                <NativeChatReplyBotContext value={replyBot}>
                  <NativeChatTranscriptRowStack slots={rows} context={context} />
                </NativeChatReplyBotContext>
              </NativeChatBotAnswerContext>
              {!working ? (
                <BotGroupOutputFiles
                  files={outputFiles}
                  opener={openFile}
                  revealOwner={files?.runtimeContext.expectedExecutionHostId ?? 'unresolved'}
                  onReference={onReferenceFile}
                  onLocate={() => {
                    if (turnSectionRef.current) scrollMessageToTop(turnSectionRef.current)
                    flashBotGroupTurn(turn.operationId)
                  }}
                />
              ) : null}
              <BotGroupLimitLine hostId={hostId} sessionId={turn.sessionId} items={items} />
            </>
          )}
        </section>
      </NativeChatLinkProviders>
    </BotGroupTranscriptOwner>
  )
})
