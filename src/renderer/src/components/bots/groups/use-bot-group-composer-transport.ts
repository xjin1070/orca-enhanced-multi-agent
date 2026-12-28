// The group composer's structured transport: routes sends and attachment uploads to the room's host
// using a stable member session id, and falls back to text-only on older paired servers.
import { useCallback, useEffect, useRef, useState } from 'react'
import { useAppStoreKey } from '@/store/use-app-store-keys'
import { useTranslate } from '@/i18n/use-translate'
import { botTarget, callBotRpc } from '@/lib/bot-hosts'
import { useStructuredAgentSessionHostCapabilityState } from '@/runtime/native-chat/host-capabilities/structured-agent-session-host-capability'
import { runtimeTargetEnvironmentId } from '@/runtime/rpc/targets/runtime-client-target'
import { BOTS_GROUP_ATTACHMENTS_RUNTIME_CAPABILITY } from '../../../../../shared/bot-runtime-capabilities'
import type { Bot } from '../../../../../shared/bot-types'
import { botFailure, botFailureText } from '../../../../../shared/bots/core/bot-failure-copy'
import { botGroupCompactCommand } from '../../../../../shared/bots/groups/bot-group-compact-command'
import {
  botGroupQuotedReplyDraft,
  roomMentions
} from '../../../../../shared/bots/groups/bot-group-mentions'
import type { BotGroup, BotGroupMessage } from '../../../../../shared/bots/groups/bot-group'
import type { BotGroupTask } from '../../../../../shared/bots/bot-group-collaboration'
import {
  discardBotItemPendingUpload,
  prepareBotItemPendingUpload,
  registerBotItemPendingUpload,
  releaseBotItemPendingUpload
} from '../../../../../shared/bots/items/bot-item-pending-comment-uploads'
import { createNonSecureContextUuid as createBrowserUuid } from '../../../../../shared/identifiers/non-secure-context-uuid'
import { folderWorkspaceKey } from '../../../../../shared/workspace/identity/workspace-scope'
import type { NativeChatStructuredComposerTransport } from '../../native-chat/composer/submit/native-chat-structured-composer-transport'
import { useNativeChatHostOutageTexts } from '../../native-chat/host-access/use-native-chat-host-send-gate'
import { BOT_GROUP_DRAFT_SCOPE_PREFIX } from '@/store/native-chat/drafts/native-chat-draft-scope'
import { botErrorText } from '../core/bot-presentation'
import type { BotGroupSession } from './BotGroupSessionReader'
import { useBotHostLabel } from '../hosts/use-bot-host-label'
import { useBotGroupCommands } from './use-bot-group-commands'
import {
  botGroupWorkflowTaskDraft,
  recordBotGroupWorkflowDispatch,
  useBotGroupWorkflow,
  workflowActiveLeadBotIds,
  workflowOutgoingText,
  workflowTaskPoolNotice
} from '../bot-group-workflow'
import {
  type BotGroupPendingPost,
  type PendingUploadControl,
  settlePendingDecision
} from './bot-group-pending-post'

const NO_OPTIONS: NativeChatStructuredComposerTransport['optionsSurface'] = {
  getSnapshot: () => [],
  subscribe: () => () => {},
  setOption: async () => ({ snapshot: [] }),
  invokeAction: async () => ({ snapshot: [] })
}

export function useBotGroupComposerTransport(props: {
  roomId: string
  threadId: string | undefined
  group: BotGroup | undefined
  /** The room's members on its host, whom a quoted reply addresses. */
  bots: readonly Bot[]
  chosen: BotGroupSession | undefined
  /** Member that receives a lead/strict room message; used for interrupt-before-send. */
  targetBotId?: string
  onSent: (message: BotGroupMessage) => void
  onError: (error: string | null) => void
  onSubmitted?: () => void
}) {
  const { roomId, threadId, group, bots, chosen, targetBotId, onSent, onError, onSubmitted } = props
  const t = useTranslate()
  const workflow = useBotGroupWorkflow(group?.id)
  const followUps = useAppStoreKey('settings', (settings) =>
    settings ? (settings.botFollowUps ?? 'steer') : undefined
  )
  const [pendingPost, setPendingPost] = useState<BotGroupPendingPost | null>(null)
  const activeRef = useRef<PendingUploadControl | null>(null)
  const suppressNextSyntheticErrorRef = useRef(false)

  useEffect(() => {
    return () => {
      const active = activeRef.current
      activeRef.current = null
      setPendingPost(null)
      if (active) {
        discardBotItemPendingUpload(active.id)
        settlePendingDecision(active, 'discard')
      }
    }
  }, [roomId, threadId])

  const retryPendingPost = useCallback(() => {
    settlePendingDecision(activeRef.current, 'retry')
  }, [])

  const discardPendingPost = useCallback(() => {
    const active = activeRef.current
    if (active && !settlePendingDecision(active, 'discard')) {
      discardBotItemPendingUpload(active.id)
    }
  }, [])

  const setPendingIfActive = (messageId: string, next: BotGroupPendingPost | null): void => {
    if (activeRef.current?.id === messageId) {
      setPendingPost(next)
    }
  }

  const clearPending = (messageId: string): void => {
    if (activeRef.current?.id === messageId) {
      activeRef.current = null
      setPendingPost(null)
    }
  }

  const abortPending = (messageId: string): false => {
    discardBotItemPendingUpload(messageId)
    clearPending(messageId)
    suppressNextSyntheticErrorRef.current = true
    return false
  }

  const postToGroup = async (
    sendGroup: BotGroup,
    sendThreadId: string | undefined,
    messageId: string,
    text: string,
    images: readonly string[],
    followUpOverride?: 'steer' | 'queue'
  ): Promise<BotGroupMessage | null> => {
    try {
      const names = Object.fromEntries(bots.map((bot) => [bot.id, bot.name]))
      const config = workflow?.config ?? {
        mode: 'discuss' as const,
        leadBotIds: [],
        leadBotId: null
      }
      let outgoingText = workflowOutgoingText(config, names, text)
      // Announcements are persistent per-group context. Deliver the full text only once to each
      // member that has not acknowledged the current version, then record that receipt in the backend.
      let cardsHash = ''
      let cardRecipients: string[] = []
      {
        try {
          const snapshot = await callBotRpc<{
            announcement: {
              version: number
              title: string
              text: string
              attachments: { name: string; storedPath?: string }[]
            } | null
            reads: { botId: string; version: number }[]
            cards?: {
              botId: string
              specialties: string
              responsibilities: string
              avoid: string
              skills: string[]
              workDirectories: string[]
              updatedAt: number
            }[]
            cardDeliveries?: { botId: string; cardsHash: string }[]
          }>(sendGroup, 'bots.groups.collaboration.read', { groupId: sendGroup.id })
          const announcement = snapshot.announcement
          const allIds = sendGroup.members.map((member) => member.botId)
          let candidates: string[] = []
          if (config.mode === 'lead' || config.mode === 'strict') {
            // Every selected lead receives the room announcement/context; strict only targets the first executor.
            candidates = workflowActiveLeadBotIds(config)
          } else if (config.mode === 'claim' || config.mode === 'arena') {
            candidates = allIds
          } else {
            // Free discussion: deliver group context only to actually addressed recipients in this draft.
            const mentioned = Object.entries(names)
              .filter(([, name]) => name && text.includes(`@${name}`))
              .map(([id]) => id)
            if (text.includes('@everyone')) candidates = allIds
            else if (mentioned.length > 0) candidates = mentioned
            else if (sendGroup.replyMode.kind === 'all') candidates = allIds
            else if (sendGroup.replyMode.kind === 'bot') candidates = [sendGroup.replyMode.botId]
          }
          const announcementRecipients = announcement
            ? candidates.filter(
                (botId) =>
                  allIds.includes(botId) &&
                  !snapshot.reads.some(
                    (row) => row.botId === botId && row.version >= announcement.version
                  )
              )
            : []
          const cards = (snapshot.cards ?? []).filter((card) => allIds.includes(card.botId))
          cardsHash = cards.map((card) => `${card.botId}:${card.updatedAt}`).join('|')
          cardRecipients =
            cards.length > 0 && cardsHash
              ? candidates.filter(
                  (botId) =>
                    allIds.includes(botId) &&
                    !(snapshot.cardDeliveries ?? []).some(
                      (row) => row.botId === botId && row.cardsHash === cardsHash
                    )
                )
              : []
          const notices: string[] = []
          if (announcement && announcementRecipients.length > 0) {
            const attachmentLines =
              announcement.attachments.length > 0
                ? `\n公告附件：${announcement.attachments.map((file) => (file.storedPath ? `${file.name}（${file.storedPath}）` : file.name)).join('、')}`
                : ''
            notices.push(
              `〔本群公告 v${announcement.version} · 仅首次阅读〕${announcement.title}\n${announcement.text}${attachmentLines}\n请阅读公告及附件，确认后运行：orca bot announcement ack --version ${announcement.version}\n〔公告结束，以下是本轮任务〕`
            )
          }
          if (cardRecipients.length > 0) {
            const lines = cards
              .map((card) =>
                [
                  `成员：${names[card.botId] ?? card.botId}（${card.botId}）`,
                  `擅长：${card.specialties || '未填写'}`,
                  `职责：${card.responsibilities || '未填写'}`,
                  `避免分派：${card.avoid || '未填写'}`,
                  `技能：${card.skills.join('、') || '未填写'}`,
                  `工作目录：${card.workDirectories.join('、') || '未填写'}`
                ].join('\n')
              )
              .join('\n\n')
            notices.push(
              `〔本群公开协作卡 · 仅首次或更新后发送〕\n${lines}\n以上是成员自愿公开的职责信息，不包含私有设定。需要时也可运行 orca bot cards 查看。\n〔协作卡结束〕`
            )
          }
          if (notices.length > 0) {
            const notice = notices.join('\n\n')
            if (config.mode === 'discuss') {
              const recipients = [...new Set([...announcementRecipients, ...cardRecipients])]
              const mention =
                recipients.length === allIds.length
                  ? '@everyone '
                  : recipients.map((botId) => `@${names[botId] ?? botId}`).join(' ') + ' '
              outgoingText = `${mention}${notice}\n${outgoingText}`
            } else {
              outgoingText = `${notice}\n${outgoingText}`
            }
          }
        } catch {
          /* group context is auxiliary; never block the user's message on it */
        }
      }
      let poolTask: BotGroupTask | null = null
      const taskDraft = botGroupWorkflowTaskDraft(config, text)
      if (taskDraft) {
        const created = await callBotRpc<{
          snapshot: { tasks: BotGroupTask[] }
          task?: BotGroupTask
        }>(sendGroup, 'bots.groups.tasks.create', { groupId: sendGroup.id, ...taskDraft })
        poolTask = created.task ?? created.snapshot.tasks.at(-1) ?? null
        if (!poolTask) throw new Error('任务已创建，但后端没有返回任务编号。')
        const primaryLeadId = workflowActiveLeadBotIds(config)[0]
        const leadName = primaryLeadId ? names[primaryLeadId] : undefined
        outgoingText =
          workflowTaskPoolNotice(poolTask, config, leadName, names) + '\n' + outgoingText
      }
      const deliveryMode = followUpOverride ?? followUps ?? 'steer'
      const interruptsSteer =
        deliveryMode === 'steer' &&
        chosen?.isWorking === true &&
        chosen.queuedMessages.steerInterrupts === true &&
        Boolean(targetBotId)
      const followUpDelivery =
        chosen?.isWorking === true
          ? deliveryMode === 'queue'
            ? ('queue' as const)
            : interruptsSteer
              ? ('interrupt' as const)
              : ('steer' as const)
          : undefined
      if (interruptsSteer) {
        // This provider cannot inject into its running turn: its Steer action is Interrupt & send.
        const stopped = await callBotRpc<{
          results: { ok: boolean; refusal?: { message: string } }[]
        }>(sendGroup, 'bots.groups.stop', {
          groupId: sendGroup.id,
          botId: targetBotId,
          threadId: sendThreadId
        })
        if (stopped.results.length === 0 || stopped.results.some((result) => !result.ok)) {
          onError(
            stopped.results.find((result) => !result.ok)?.refusal?.message ??
              t('bots.groups.stopCouldNotBeConfirmed', 'Stop could not be confirmed.')
          )
          return null
        }
      }
      const { message } = await callBotRpc<{ message: BotGroupMessage }>(
        sendGroup,
        'bots.groups.send',
        {
          groupId: sendGroup.id,
          threadId: sendThreadId,
          revision: sendGroup.revision,
          messageId,
          followUps: deliveryMode,
          ...(followUpDelivery ? { followUpDelivery } : {}),
          text: outgoingText,
          ...(images.length > 0 ? { images } : {})
        }
      )
      if (cardRecipients.length > 0 && cardsHash) {
        void callBotRpc(sendGroup, 'bots.groups.cards.delivered', {
          groupId: sendGroup.id,
          botIds: cardRecipients,
          cardsHash
        }).catch(() => {})
      }
      recordBotGroupWorkflowDispatch(
        sendGroup.id,
        config,
        sendGroup.members.map((member) => member.botId),
        text,
        poolTask
      )
      onSent(message)
      onError(null)
      return message
    } catch (error) {
      onError(botErrorText(error))
      return null
    }
  }

  /** Posts to the room and shows any refusal itself; the composer's send also mutes its follow-up error. */
  const post = async (
    text: string,
    images: string[] = [],
    followUpOverride?: 'steer' | 'queue'
  ): Promise<BotGroupMessage | null> => {
    if (!group || activeRef.current !== null) {
      return null
    }
    const messageId = createBrowserUuid()
    activeRef.current = { id: messageId, decide: null }
    setPendingPost({ id: messageId, text, images })
    const message = await postToGroup(group, threadId, messageId, text, images, followUpOverride)
    clearPending(messageId)
    return message
  }

  const target = group ? botTarget(group) : null
  const runtimeEnvironmentId = target ? runtimeTargetEnvironmentId(target) : null
  const hostLabel = useBotHostLabel(group?.hostId ?? 'local')
  const remoteCapability = useStructuredAgentSessionHostCapabilityState(
    runtimeEnvironmentId !== null ? target : null,
    BOTS_GROUP_ATTACHMENTS_RUNTIME_CAPABILITY,
    true
  )
  const commands = useBotGroupCommands(group, bots)
  // An unknown paired-host capability still blocks `images` until verified, but never blames host version.
  const hostTakesAttachments = runtimeEnvironmentId === null || remoteCapability === 'supported'
  const hostName = hostLabel ?? t('bots.items.comment.thisServer', 'This server')
  // The room host's outage holds Send, and its live row's words say why nothing attaches.
  const { sendBlockedReason: outageReason, noticeText } = useNativeChatHostOutageTexts(target)
  const attachmentBlockedNotice =
    noticeText ??
    (remoteCapability === 'unsupported'
      ? t(
          'bots.groups.attachmentsHostTooOld',
          '{{host}} needs an update to attach files in group chats.',
          { host: hostName }
        )
      : t(
          'bots.groups.attachmentsHostUnreachable',
          "Can't reach {{host}}. Check that it's online and connected, then try again.",
          { host: hostName }
        ))
  // Pick a stable member session so typing `@Bot` never changes the composer target mid-upload.
  const uploadSessionId = group?.members[0]?.sessionId ?? null
  const acceptsImages = Boolean(group && hostTakesAttachments && uploadSessionId)
  const sendOut = pendingPost !== null
  const sendBlockedReason =
    outageReason ??
    (sendOut
      ? t(
          'components.native-chat.composer.sendingPreviousMessage',
          'Sending your previous message…'
        )
      : null)

  const transport: NativeChatStructuredComposerTransport = {
    runtime: runtimeEnvironmentId ? 'remote' : 'local',
    sessionId: uploadSessionId ?? `${BOT_GROUP_DRAFT_SCOPE_PREFIX}${roomId}`,
    runtimeEnvironmentId,
    ...(runtimeEnvironmentId !== null && !hostTakesAttachments
      ? { sessionPending: true, sessionPendingNotice: attachmentBlockedNotice }
      : {}),
    capturePresentation: chosen?.capturePresentation ?? (() => () => true),
    addressReply: (text, botId) => {
      const sent = group && botId ? botGroupQuotedReplyDraft(botId, text, group, bots) : text
      if (sent === null) {
        return { error: botFailureText(botFailure('groupMentionAmbiguous'), t) }
      }
      const command = group && botGroupCompactCommand(sent, roomMentions(sent, group, bots))
      return { text: sent, ...(command ? { command: true } : {}) }
    },
    ...commands,
    acceptsImages,
    worktreeId: group && folderWorkspaceKey(group.folderWorkspaceId),
    optionsSurface: chosen?.optionSurface ?? NO_OPTIONS,
    optionSnapshot: chosen?.optionSnapshot ?? [],
    contextUsage: chosen?.contextUsage,
    sendFollowUp: { action: followUps ?? 'steer', offersChoice: true },
    steerInterrupts: chosen?.queuedMessages.steerInterrupts === true,
    sendOut,
    ...(sendBlockedReason !== null ? { sendBlockedReason } : {}),
    send: async (text, attachments, request) => {
      if (!group || activeRef.current !== null) {
        suppressNextSyntheticErrorRef.current = false
        return false
      }
      if (attachments.length > 0 && !hostTakesAttachments) {
        onError(attachmentBlockedNotice)
        suppressNextSyntheticErrorRef.current = true
        return false
      }
      suppressNextSyntheticErrorRef.current = false
      const images = attachments.map(({ path }) => path)
      const baseFollowUp = followUps ?? 'steer'
      const deliveryMode = request?.alternate
        ? baseFollowUp === 'queue'
          ? 'steer'
          : 'queue'
        : baseFollowUp
      const prepareAttachments = request?.prepareAttachments
      if (!prepareAttachments) {
        const ok = (await post(text, images, deliveryMode)) !== null
        suppressNextSyntheticErrorRef.current = !ok
        return ok
      }

      const messageId = createBrowserUuid()
      const sendGroup = group
      const sendThreadId = threadId
      registerBotItemPendingUpload(messageId, {
        prepare: async (controls) => {
          const prepared = await prepareAttachments(
            {
              text,
              attachments: attachments.map(({ path, previewUrl, connectionId }) => ({
                path,
                previewUri: previewUrl ?? '',
                ...(connectionId ? { connectionId } : {})
              }))
            },
            () => true,
            controls
          )
          return {
            text: prepared.text,
            paths: prepared.attachments?.map((attachment) => attachment.path) ?? []
          }
        },
        release: () => {}
      })
      activeRef.current = { id: messageId, decide: null }
      setPendingPost({ id: messageId, text, images, upload: 'uploading' })
      onSubmitted?.()

      while (true) {
        const outcome = await prepareBotItemPendingUpload(messageId)
        if (!outcome || outcome.status === 'discarded' || activeRef.current?.id !== messageId) {
          return abortPending(messageId)
        }
        if (outcome.status === 'prepared') {
          setPendingIfActive(messageId, {
            id: messageId,
            text: outcome.text,
            images: [...outcome.paths]
          })
          const message = await postToGroup(
            sendGroup,
            sendThreadId,
            messageId,
            outcome.text,
            outcome.paths,
            deliveryMode
          )
          if (!message) {
            return abortPending(messageId)
          }
          request.onSettled?.('recorded')
          releaseBotItemPendingUpload(messageId)
          clearPending(messageId)
          return true
        }
        setPendingIfActive(messageId, {
          id: messageId,
          text,
          images,
          upload: 'failed',
          ...(outcome.status === 'stalled' ? { stalled: true as const } : {})
        })
        const choice = await new Promise<'retry' | 'discard'>((resolve) => {
          if (activeRef.current?.id !== messageId) {
            resolve('discard')
            return
          }
          activeRef.current.decide = resolve
        })
        if (choice === 'discard' || activeRef.current?.id !== messageId) {
          return abortPending(messageId)
        }
        setPendingIfActive(messageId, { id: messageId, text, images, upload: 'uploading' })
      }
    },
    onError: (error) => {
      if (error !== null && suppressNextSyntheticErrorRef.current) {
        suppressNextSyntheticErrorRef.current = false
        return
      }
      suppressNextSyntheticErrorRef.current = false
      onError(error)
    }
  }

  return { transport, post, pendingPost, retryPendingPost, discardPendingPost }
}
