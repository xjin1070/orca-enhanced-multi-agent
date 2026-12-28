import { BotGroupStart } from './BotGroupChatStart'
import { botTarget, callBotRpc } from '@/lib/bot-hosts'
import { botGroupReplyDraft } from '../../../../../shared/bots/groups/bot-group-mentions'
import { botGroupOwnerVisibleText } from '../../../../../shared/bots/bot-group-owner-display'
import { BotGroupTranscriptOwner, useBotGroupFileContexts } from './BotGroupTranscriptOwner'
import { translate } from '@/i18n/i18n'
import { useTranslate } from '@/i18n/use-translate'
import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useAppStore } from '@/store'
import { Button } from '@/components/ui/button'
import { toast } from 'sonner'
import { useBots } from '@/lib/bot-catalog'
import { useBotGroups } from '@/lib/bot-group-list'
import { botGroupRoomLabel } from '@/lib/bot-group-room-label'
import { useBotGroupTranscript } from './use-bot-group-transcript'
import { useBotGroupRoomRead } from './use-bot-group-room-read'
import {
  botGroupOwnerMessageBlocks,
  botGroupRoom,
  findBotGroupRoom,
  type BotGroupMessage
} from '../../../../../shared/bots/groups/bot-group'
import { NativeChatComposer } from '../../native-chat/composer/NativeChatComposer'
import { NativeChatPaneFileDropSurface } from '../../native-chat/attachments/intake/NativeChatPaneFileDropSurface'
import { useBotGroupComposerRoom, useBotGroupRoomNotices } from './use-bot-group-composer-room'
import { botGroupPendingPostMessage } from './bot-group-pending-post'
import { useBotGroupComposerTransport } from './use-bot-group-composer-transport'
import { useBotTranscriptFollow } from '../chats/use-bot-transcript-follow'
import { NativeChatMentionNamesContext } from '../../native-chat/native-chat-markdown-mentions'
import { botGroupRoomTimeline } from '../../../../../shared/bots/groups/bot-group-room-order'
import { unaskedOwnerPostIds } from './BotGroupUnaskedLine'
import { NativeChatTranscriptColumn } from '../../native-chat/NativeChatTranscriptColumn'
import { BOT_GROUP_TRANSCRIPT_COLUMN_CLASS } from '../../native-chat/appearance/native-chat-appearance-style'
import { NativeChatTranscriptViewport } from '../../native-chat/NativeChatTranscriptViewport'
import { useNativeChatViewState } from '../../native-chat/pane/ownership/native-chat-view-memory'
import {
  NativeChatDock,
  NativeChatDockTranscript
} from '../../native-chat/pane/dock/NativeChatDock'
import { useNativeChatSurface } from '../../native-chat/use-native-chat-surface'
import { BotGroupChatHeader } from './BotGroupChatHeader'
import { BotGroupOnboardingTour } from '../BotGroupOnboardingTour'
import { BotGroupWorkflowActionBar } from '../BotGroupWorkflowActionBar'
import {
  reconcileBotGroupWorkflow,
  reconcileBotGroupWorkflowTasks,
  useBotGroupWorkflow,
  workflowActiveLeadBotIds
} from '../bot-group-workflow'
import { BotGroupLeadSummaryDock, collectBotGroupLeadSummaries } from '../BotGroupLeadSummaryDock'
import { BotGroupQueuedSummary } from '../BotGroupQueuedSummary'
import { BotGroupConversationWidthHandles } from '../BotGroupConversationWidthHandles'
import { useBotGroupConversationWidth } from '../bot-group-conversation-width'
import { groupBotFilePool } from '../bot-group-file-pool'
import {
  acknowledgeBotGroupLeadCompletion,
  clearBotGroupLeadCompletion,
  publishBotGroupLeadCompletion,
  useBotGroupLeadCompletion
} from '../bot-group-lead-completion'
import { filterBotGroupOutputs } from '../bot-group-output-filter'
import { NativeChatSurface, NativeChatSurfaceFindBar } from '../../native-chat/NativeChatSurface'
import { NativeChatLinkProviders } from '../../native-chat/links/actions/NativeChatLinkProviders'
import { useBotGroupLinkContextFor, type BotGroupRoomLinks } from './use-bot-group-room-links'
import { MessageRow } from '../../native-chat/messages/rows/NativeChatMessageRow'
import { BotGroupSessionReader, useBotGroupSessions } from './BotGroupSessionReader'
import { useBotGroupReaders } from './use-bot-group-readers'
import { BotGroupMessageList, type BotGroupMessageListHandle } from './BotGroupMessageList'
import { BotGroupTaskNavigator } from '../BotGroupTaskNavigator'
import { botGroupTaskAnchors } from '../bot-group-task-anchors'
import { botErrorText } from '../core/bot-presentation'
import { BotGroupTranscriptRows, useBotGroupTranscriptRows } from './bot-group-transcript-rows'
import { nativeChatFindQuery } from '../../native-chat/viewport/find/native-chat-find-query'
import type { NativeChatMessage } from '../../../../../shared/native-chat/native-chat-types'
import { BotGroupApprovalDock } from './BotGroupApprovalDock'
import { BOT_GROUP_DRAFT_SCOPE_PREFIX } from '@/store/native-chat/drafts/native-chat-draft-scope'
import {
  readNativeChatDraftCache,
  writeNativeChatDraftCache
} from '@/store/native-chat/drafts/native-chat-draft-views'
import { nativeChatUploadDeliveryNotice } from '../../native-chat/session/structured/delivery/structured-agent-session-delivery-notices'
import type { NativeChatComposerHandle } from '@/store/native-chat/mounted-composers/native-chat-composer-handle'
import { collaborationActions, useBotGroupCollaboration } from '../bot-group-collaboration-store'
import { GroupPromptTemplatesContext } from '../../prompt-shelf/group-prompt-templates'

const GroupComposer = memo(NativeChatComposer)
const EMPTY_MESSAGES: BotGroupMessage[] = []

export function BotGroupChat({
  roomId,
  tabId,
  isVisible,
  isFocusedGroup
}: {
  /** The room tab's entity: the group's id, or one of its threads'. */
  roomId: string
  tabId: string
  isVisible: boolean
  isFocusedGroup: boolean
}): React.JSX.Element {
  const t = useTranslate()
  const groups = useBotGroups()
  const place = findBotGroupRoom(groups, roomId)
  const placeGroup = place?.group
  const threadId = place?.threadId
  // Thread rooms derive a `{ ...group, members }` view; memoize so `readers` stays stable while transcript data is loading.
  const found = useMemo(
    () => (placeGroup ? botGroupRoom(placeGroup, threadId) : undefined),
    [placeGroup, threadId]
  )
  const roomName = placeGroup ? botGroupRoomLabel(placeGroup, threadId) : undefined
  useEffect(() => {
    if (roomName) {
      useAppStore.getState().setTabLabel(tabId, roomName)
    }
  }, [tabId, roomName])
  const bots = useBots()

  const { notices, setError } = useBotGroupRoomNotices(placeGroup)
  const [conversationWidth, setConversationWidth] = useBotGroupConversationWidth()
  const { sessions, report } = useBotGroupSessions()
  const { data, apply, loadEarlier } = useBotGroupTranscript(
    place?.group,
    threadId,
    isVisible,
    setError
  )
  const group = data?.group ?? found
  const { snapshot: collaboration } = useBotGroupCollaboration(group)
  const fileContexts = useBotGroupFileContexts(bots, group, tabId)
  const roomContext = (group && fileContexts.get(group.id)) ?? null
  useBotGroupRoomRead(group?.folderWorkspaceId, isVisible)
  const loaded = data?.messages ?? EMPTY_MESSAGES
  const messages = useMemo(
    () => botGroupRoomTimeline(loaded, data?.replies),
    [loaded, data?.replies]
  )
  const unaskedOwnerIds = useMemo(() => unaskedOwnerPostIds(loaded), [loaded])
  const readers = useBotGroupReaders(group, bots, messages)
  const roomScope = `${BOT_GROUP_DRAFT_SCOPE_PREFIX}${roomId}`
  const { room, mentionNames, recipientId, localBots } = useBotGroupComposerRoom(
    roomScope,
    group,
    bots,
    (group) => apply({ kind: 'group', group: botGroupRoom(group, threadId) })
  )
  const chosenId = group?.members.find((member) => member.botId === recipientId)?.sessionId
  const chosen = chosenId ? sessions.get(chosenId) : undefined
  const composerRef = useRef<NativeChatComposerHandle>(null)
  const working =
    group?.members.some((member) => sessions.get(member.sessionId)?.isWorking) ?? false
  useEffect(() => {
    if (!group) return
    reconcileBotGroupWorkflowTasks(group.id, collaboration.tasks)
  }, [group, collaboration.tasks])
  useEffect(() => {
    if (!group) return
    reconcileBotGroupWorkflow(
      group.id,
      new Map(
        group.members.map((member) => [
          member.botId,
          sessions.get(member.sessionId)?.isWorking ?? false
        ])
      )
    )
  }, [group, sessions])
  const groupPromptTemplates = useMemo(
    () =>
      group
        ? {
            groupId: group.id,
            templates: collaboration.templates ?? [],
            canEdit: true,
            save: async (input: Parameters<typeof collaborationActions.savePromptTemplate>[1]) =>
              Boolean(await collaborationActions.savePromptTemplate(group, input)),
            remove: async (templateId: string, expectedRevision: number) =>
              Boolean(
                await collaborationActions.deletePromptTemplate(group, templateId, expectedRevision)
              )
          }
        : null,
    [group, collaboration.templates]
  )
  const [rows] = useState(() => new BotGroupTranscriptRows())
  const [outputFilterBotId, setOutputFilterBotId] = useState<string | null>(null)
  useEffect(() => {
    setOutputFilterBotId(null)
  }, [roomId])
  useEffect(() => {
    if (
      outputFilterBotId !== null &&
      group &&
      !group.members.some((member) => member.botId === outputFilterBotId)
    ) {
      setOutputFilterBotId(null)
    }
  }, [group, outputFilterBotId])
  const visibleMessages = useMemo(
    () => filterBotGroupOutputs(messages, outputFilterBotId),
    [messages, outputFilterBotId]
  )
  const taskAnchors = useMemo(
    () => botGroupTaskAnchors(visibleMessages, sessions),
    [visibleMessages, sessions]
  )
  const taskListRef = useRef<BotGroupMessageListHandle>(null)
  const navigateTask = useCallback((operationId: string): boolean => {
    return taskListRef.current?.scrollToTurn(operationId) ?? false
  }, [])
  const workflow = useBotGroupWorkflow(group?.id)
  // Lead mode returns every selected lead; strict mode only ever returns its first executor.
  const activeLeadIds = useMemo(
    () => (workflow ? workflowActiveLeadBotIds(workflow.config) : []),
    [workflow]
  )
  const agentsActive =
    group?.members.some((member) => {
      const session = sessions.get(member.sessionId)
      return session?.isWorking === true
    }) ?? false
  const leadSummaries = useMemo(
    () =>
      workflow?.config.mode === 'lead' && !agentsActive
        ? collectBotGroupLeadSummaries(messages, activeLeadIds)
        : [],
    [activeLeadIds, agentsActive, messages, workflow?.config.mode]
  )
  const leadCompletion = useBotGroupLeadCompletion(group?.id)
  const leadRoundActiveRef = useRef(false)
  useEffect(() => {
    if (!group) return
    if (workflow?.config.mode !== 'lead') {
      leadRoundActiveRef.current = false
      clearBotGroupLeadCompletion(group.id)
      return
    }
    if (agentsActive) {
      leadRoundActiveRef.current = true
      clearBotGroupLeadCompletion(group.id)
      return
    }
    if (leadSummaries.length === 0) {
      clearBotGroupLeadCompletion(group.id)
      return
    }
    if (leadRoundActiveRef.current) {
      leadRoundActiveRef.current = false
      const primarySummary = leadSummaries[0]
      if (primarySummary) {
        // The completion store still tracks one operationId; the dock glows when any displayed summary matches.
        publishBotGroupLeadCompletion(group.id, {
          operationId: primarySummary.operationId,
          botName: primarySummary.botName
        })
      }
    }
  }, [agentsActive, group, leadSummaries, workflow?.config.mode])
  const groupFiles = useMemo(() => groupBotFilePool(messages, sessions), [messages, sessions])
  const referenceGroupFile = useCallback((path: string): boolean => {
    const ok = composerRef.current?.insertFileReferences?.([path]) ?? false
    if (ok) {
      toast.success(`已引用 ${path.split(/[\\/]/).pop() ?? path}`)
    } else {
      toast.error('无法引用文件：输入框当前不可用')
    }
    return ok
  }, [])
  const locateLeadSummary = useCallback(
    (operationId: string): void => {
      const targetBotId =
        leadSummaries.find((summary) => summary.operationId === operationId)?.botId ??
        activeLeadIds[0]
      if (outputFilterBotId !== null && outputFilterBotId !== targetBotId) {
        setOutputFilterBotId(null)
        requestAnimationFrame(() => {
          requestAnimationFrame(() => taskListRef.current?.scrollToTurn(operationId))
        })
        return
      }
      taskListRef.current?.scrollToTurn(operationId)
    },
    [activeLeadIds, leadSummaries, outputFilterBotId]
  )
  const locateTaskTurn = useCallback(
    (operationId: string): boolean => {
      if (outputFilterBotId !== null) {
        setOutputFilterBotId(null)
        requestAnimationFrame(() => {
          requestAnimationFrame(() => taskListRef.current?.scrollToTurn(operationId))
        })
        return true
      }
      return taskListRef.current?.scrollToTurn(operationId) ?? false
    },
    [outputFilterBotId]
  )
  const outputFilterActive = outputFilterBotId !== null
  const ownerRows = useMemo(
    () =>
      new Map(
        messages.flatMap((message): [string, NativeChatMessage][] =>
          message.author.kind === 'owner'
            ? (() => {
                const delivery = message.followUpDelivery ?? message.followUps
                return [
                  [
                    message.id,
                    {
                      id: message.id,
                      role: 'user',
                      blocks: botGroupOwnerMessageBlocks({
                        text: botGroupOwnerVisibleText(message.text),
                        images: message.images
                      }),
                      timestamp: message.createdAt,
                      source: 'transcript',
                      ...(delivery ? { followUpDelivery: delivery } : {}),
                      ...(message.automationRun ? { automationRun: message.automationRun } : {})
                    }
                  ]
                ]
              })()
            : []
        )
      ),
    [messages]
  )
  const ownerRowList = useMemo(() => [...ownerRows.values()], [ownerRows])
  useBotGroupTranscriptRows(rows, 'room', ownerRowList)
  const follow = useBotTranscriptFollow({
    rows,
    itemCount: visibleMessages.reduce(
      (count, message) =>
        count +
        1 +
        message.turns.length +
        (message.remoteAsks?.filter((ask) => ask.reply).length ?? 0),
      0
    ),
    isWorking: working,
    isVisible,
    disableReaderAnchor: true
  })
  const roomLinkContext = roomContext?.fileLinkContext ?? null
  const linkContextFor = useBotGroupLinkContextFor(fileContexts, roomLinkContext)
  const surface = useNativeChatSurface({
    tabId,
    sessionId: roomScope,
    isVisible,
    isFocusedGroup,
    composerRef,
    transcriptRef: follow.transcriptRef,
    fileLinkContext: roomLinkContext,
    composerReady: Boolean(group),
    conversationShown: messages.length > 0,
    menu: {
      showTerminalPaneActions: false,
      fileLinkContext: linkContextFor
    },
    sessionHistory: 'workspace'
  })
  const { onLinkClick } = surface
  const roomLinks = useMemo<BotGroupRoomLinks>(
    () => ({ onLinkClick, request: surface.requestLinkActions, rootRef: surface.rootRef }),
    [onLinkClick, surface.requestLinkActions, surface.rootRef]
  )
  const stop = useCallback(
    (botId?: string) => {
      if (!group) {
        return
      }
      void callBotRpc<{ results: { ok: boolean; refusal?: { message: string } }[] }>(
        group,
        'bots.groups.stop',
        { groupId: group.id, botId, threadId }
      )
        .then(({ results }) => {
          for (const result of results) {
            if (!result.ok) {
              toast.error(
                result.refusal?.message ??
                  translate('bots.groups.stopCouldNotBeConfirmed', 'Stop could not be confirmed.')
              )
            }
          }
        })
        .catch((error: unknown) => toast.error(botErrorText(error)))
    },
    [group, threadId]
  )
  const stopAll = useCallback(() => stop(), [stop])
  const editQueuedOwnerMessage = useCallback(
    (message: BotGroupMessage): void => {
      // The queue entry was withdrawn; put the owner's own words (not injected prompts) back for editing.
      writeNativeChatDraftCache(roomScope, botGroupOwnerVisibleText(message.text))
      composerRef.current?.focus()
    },
    [roomScope]
  )
  const reply = useCallback(
    (botId: string) => {
      if (!group) {
        return
      }
      writeNativeChatDraftCache(
        roomScope,
        botGroupReplyDraft(botId, readNativeChatDraftCache(roomScope), group, localBots)
      )
      composerRef.current?.focus()
    },
    [roomScope, group, localBots]
  )

  const { jumpToLatest, scrollMessageToTop } = follow
  // This visit takes a notification click's request from the tab, so leaving the room ends it.
  const [asked, setAsked] = useNativeChatViewState<object | null>('bot-group-show-latest', null)
  const [latestAsked, setLatestAsked] = useState<object | null>(null)
  const isFront = isVisible && isFocusedGroup
  useEffect(() => {
    if (asked) {
      setAsked((current) => (current === asked ? null : current))
    }
    if (asked || !isFront) {
      setLatestAsked(isFront ? asked : null)
    }
  }, [asked, isFront, setAsked])
  const showLatest = useCallback(() => {
    jumpToLatest()
    setLatestAsked(null)
  }, [jumpToLatest])
  const onSent = useCallback(
    (message: BotGroupMessage) => {
      apply({ kind: 'sent', message })
      jumpToLatest()
    },
    [apply, jumpToLatest]
  )
  const { transport, post, pendingPost, retryPendingPost, discardPendingPost } =
    useBotGroupComposerTransport({
      roomId,
      threadId,
      group,
      bots: localBots,
      chosen,
      targetBotId:
        (workflow?.config.mode === 'strict' ||
        (workflow?.config.mode === 'lead' && activeLeadIds.length === 1)
          ? activeLeadIds[0]
          : recipientId) ?? undefined,
      onSent,
      onError: setError,
      onSubmitted: jumpToLatest
    })
  const pendingRow =
    pendingPost && !outputFilterActive && !ownerRows.has(pendingPost.id) ? pendingPost : null
  return (
    <NativeChatPaneFileDropSurface className="relative flex h-full min-h-0 min-w-0 w-full">
      <NativeChatSurface
        surface={surface}
        working={working}
        data-bot-group={group?.id}
        className="relative"
        appearanceOverrides={{ '--chat-content-max-width': `${conversationWidth}px` }}
      >
        <BotGroupConversationWidthHandles
          width={conversationWidth}
          onChange={setConversationWidth}
        />
        {group
          ? readers.map((turn) => (
              <BotGroupSessionReader
                key={turn.sessionId}
                target={botTarget(group)}
                turn={turn}
                chosen={turn.sessionId === chosenId}
                visible={isVisible}
                report={report}
              />
            ))
          : null}
        <BotGroupOnboardingTour enabled={Boolean(group && roomName && !surface.find.isOpen)} />
        {group && roomName && !surface.find.isOpen ? (
          <BotGroupChatHeader
            group={group}
            title={roomName}
            selectedBotId={outputFilterBotId}
            onSelectBot={setOutputFilterBotId}
            files={groupFiles}
            fileContexts={fileContexts}
            onReferenceFile={referenceGroupFile}
            onLocateTurn={locateTaskTurn}
          />
        ) : null}
        <NativeChatDockTranscript>
          <NativeChatMentionNamesContext.Provider value={mentionNames}>
            <NativeChatTranscriptViewport
              scrollRef={follow.scrollRef}
              scrollerProps={follow.scrollerProps}
              toolRunScroll={follow.toolRunScroll}
              forwardedGesture={follow.forwardedGesture}
              showJump={follow.showJump}
              onJump={follow.jumpToLatest}
              deferToolRunMount
              memoryKey={`bot-group:${roomId}`}
              overlays={<NativeChatSurfaceFindBar surface={surface} isVisible={isVisible} />}
            >
              <BotGroupTranscriptOwner
                context={roomContext}
                sessionId={null}
                tabId={tabId}
                isVisible={isVisible}
              >
                <NativeChatTranscriptColumn
                  ref={follow.contentRef}
                  className={BOT_GROUP_TRANSCRIPT_COLUMN_CLASS}
                >
                  {data?.hasEarlier ? (
                    <Button variant="ghost" size="sm" onClick={loadEarlier}>
                      {t('bots.groups.loadEarlierMessages', 'Load earlier messages')}
                    </Button>
                  ) : null}
                  {!data ? (
                    <p className="text-sm text-chat-foreground-faint">
                      {t('bots.groups.loadingGroup', 'Loading group…')}
                    </p>
                  ) : messages.length === 0 && !pendingRow ? (
                    <BotGroupStart
                      room={room}
                      group={data.group}
                      bots={localBots}
                      scope={roomScope}
                      focus={() => composerRef.current?.focus()}
                    />
                  ) : visibleMessages.length === 0 ? (
                    <p
                      data-bot-group-output-empty=""
                      className="py-6 text-center text-sm text-chat-foreground-faint"
                    >
                      该 Bot 在当前群聊还没有输出。
                    </p>
                  ) : (
                    <BotGroupMessageList
                      messages={visibleMessages}
                      hostId={data.group.hostId}
                      groupId={data.group.id}
                      threadId={threadId}
                      tabId={tabId}
                      isVisible={isVisible}
                      findActive={
                        surface.find.isOpen && nativeChatFindQuery(surface.find.query).length > 0
                      }
                      scrollRef={follow.scrollRef}
                      programmaticScrollMarks={follow.programmaticScrollMarks}
                      isFollowingEnd={follow.isFollowingEnd}
                      readerAtEnd={follow.readerAtEnd}
                      leaveEnd={follow.leaveEnd}
                      showLatest={isFront && latestAsked ? showLatest : null}
                      ownerRows={ownerRows}
                      roomContext={roomContext}
                      fileContexts={fileContexts}
                      roomLinks={roomLinks}
                      roomRows={rows}
                      sessions={sessions}
                      onStop={stop}
                      onReply={reply}
                      scrollMessageToTop={scrollMessageToTop}
                      unaskedOwnerIds={unaskedOwnerIds}
                      navigationRef={taskListRef}
                      onReferenceFile={referenceGroupFile}
                      onEditQueuedOwnerMessage={editQueuedOwnerMessage}
                    />
                  )}
                  {data && pendingRow ? (
                    <MessageRow
                      message={botGroupPendingPostMessage(pendingRow)}
                      expandSignal={false}
                      structuredAttachments
                      runtimeContext={roomContext?.runtimeContext ?? null}
                      onScrollMessageToTop={scrollMessageToTop}
                      deliveryNotice={
                        nativeChatUploadDeliveryNotice({
                          uploadState: pendingRow.upload,
                          stalled: pendingRow.stalled,
                          onRetry: retryPendingPost,
                          onDismiss: discardPendingPost
                        }) ?? { sending: true }
                      }
                    />
                  ) : null}
                </NativeChatTranscriptColumn>
              </BotGroupTranscriptOwner>
            </NativeChatTranscriptViewport>
          </NativeChatMentionNamesContext.Provider>
        </NativeChatDockTranscript>
        <NativeChatDock active={isVisible}>
          {group && leadSummaries.length > 0 ? (
            <NativeChatLinkProviders
              links={{ onLinkClick: roomLinks.onLinkClick, openFile: surface.openFile }}
            >
              <BotGroupLeadSummaryDock
                summaries={leadSummaries}
                onLocate={locateLeadSummary}
                completed={leadSummaries.some(
                  (summary) => summary.operationId === leadCompletion?.operationId
                )}
                onAcknowledge={() => acknowledgeBotGroupLeadCompletion(group.id)}
              />
            </NativeChatLinkProviders>
          ) : null}
          {group ? (
            <BotGroupApprovalDock
              group={group}
              messages={loaded}
              sessions={sessions}
              bots={localBots}
              post={post}
              isPosting={pendingPost !== null}
              onError={setError}
            />
          ) : null}
          {group ? (
            <BotGroupWorkflowActionBar
              group={group}
              members={localBots ?? []}
              onSubmit={() => composerRef.current?.submit?.()}
              navigation={<BotGroupTaskNavigator anchors={taskAnchors} onNavigate={navigateTask} />}
            />
          ) : null}
          <BotGroupQueuedSummary messages={messages} sessions={sessions} />
          <GroupPromptTemplatesContext.Provider value={groupPromptTemplates}>
            <GroupComposer
              ref={composerRef}
              terminalTabId={tabId}
              paneKey={roomScope}
              draftScopeKey={roomScope}
              targetPtyId={null}
              agent={
                chosen?.agent ??
                readers.find((reader) => reader.sessionId === chosenId)?.agent ??
                'claude'
              }
              structuredTransport={transport}
              room={room}
              isWorking={working}
              canSend={Boolean(group)}
              onStop={stopAll}
              notices={notices}
            />
          </GroupPromptTemplatesContext.Provider>
        </NativeChatDock>
      </NativeChatSurface>
    </NativeChatPaneFileDropSurface>
  )
}
