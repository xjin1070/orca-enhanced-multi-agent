import { Sparkles, X } from 'lucide-react'
import { useCallback, useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import {
  BOT_GROUP_ONBOARDING_STEPS,
  consumePendingBotGroupOnboardingTour,
  markBotGroupOnboardingSeen,
  onOpenBotGroupOnboardingTour,
  shouldAutoOpenBotGroupOnboarding
} from './bot-group-onboarding-state'

type TourRect = {
  left: number
  top: number
  right: number
  bottom: number
  width: number
  height: number
}

export type BotGroupOnboardingStep = {
  id: string
  title: string
  body: string
  tip?: string
  /** data-bot-tour value of the real control this step highlights; absent for a centered introduction. */
  target?: string
}

export const BOT_GROUP_ONBOARDING_STEPS: readonly BotGroupOnboardingStep[] = [
  {
    id: 'welcome',
    title: '欢迎使用 Agent 协作',
    body: '在这里，多个 Bot 可以作为独立 Agent 一起完成任务。这张教程带你认识左侧分区、群聊顶部工具和右侧 Agent 协作面板。',
    tip: '教程只介绍界面，不会替你发送消息或改动任何任务。'
  },
  {
    id: 'workflow',
    title: '顶部：选择运行模式',
    body: '顶部选择自由讨论、主 Agent 统筹、成员自主认领、并行评比或严格省流。主 Agent 模式下，用「主 Agent」下拉菜单切换负责人；底部按钮随模式变成「发送给主 Agent」「发布到任务池」「发起并行评比」或「严格省流发送」。旁边的「子Agent」开关决定是否允许成员调用自己的原生子 Agent：团队模式默认允许，严格省流默认禁用，也可手动允许但可能增加成本。严格省流只是提示词约定，不硬性限制工具、步数、输出长度或 token 预算。',
    tip: '当前是前端工作流原型：协作约定会附加到消息，右侧显示分配状态；尚无后端任务锁、独立工作区或强制工具限制。',
    target: 'workflow-mode'
  },
  {
    id: 'sidebar',
    title: '左侧：先选协作组',
    body: 'Bots 下面分为「单个 Bot」和「Agent 协作」。点击分区标题可以独立折叠；点「+」可以新建协作组或 Bot。',
    tip: '单个 Bot 是独立身份；同一个 Bot 加入不同协作组，会各自拥有独立的成员会话。',
    target: 'sidebar-groups'
  },
  {
    id: 'filter',
    title: '顶部头像：只看某个 Agent',
    body: '点某个 Bot 的头像，只保留它在当前协作组的输出；再点一次或点「全部」恢复整个群聊时间线。',
    tip: '筛选只改变你看到的内容，不会停止其他成员工作。',
    target: 'output-filter'
  },
  {
    id: 'trace',
    title: '过程：关闭／摘要／详细',
    body: '摘要显示工具、改动和模型提供的可见思考摘要；详细会展开 Orca 原生完整轨迹。底层确认上下文压缩时，会显示醒目的压缩边界。',
    tip: '看不到模型私有思维链；这里仅展示 Orca 已经记录的可见过程。',
    target: 'trace-mode'
  },
  {
    id: 'board',
    title: '右侧：Agent 协作实时面板',
    body: '每张卡显示 Agent 状态、任务、专属会话、模型和上下文。展开「详细」卡后，可在「模型」下拉框为该 Agent 快捷切换模型；选项由它自己的提供商提供，工作中或不支持热切换时会禁用。上下文按上次响应估算会明确标注；自动压缩阈值只在底层真实上报时出现。',
    tip: '右上角「?」可以随时重新打开这张教程。',
    target: 'progress-board'
  },
  {
    id: 'views',
    title: '每个 Agent 独立选择显示方式',
    body: '卡片顶部的三个小按钮：「折叠」只留名称和状态，「精简」显示任务计数与上下文摘要，「详细」展开全部内容和重置入口。面板标题旁的「全部」可以一次设置所有 Agent；之后单独调整某个 Agent 时会显示为混合状态。',
    tip: '直接点卡片区域会自适应切换：详细→折叠，折叠或精简→详细；再点一次恢复原设置。每张卡的选择分别保存，重启后仍保留。',
    target: 'card-view'
  },
  {
    id: 'collapse',
    title: '长输出可以收起',
    body: '每个 Bot 回合的头部、停止和回复按钮旁有收起箭头。点一下把长正文、大图和过程轨迹折叠成短预览；点折叠卡即可重新展开。',
    target: 'collapse-toggle'
  },
  {
    id: 'files',
    title: '成品文件贴在本回合下方',
    body: '回答中明确交付的 PDF、Word、脚本等文件会显示为原生文件卡片，点击即可用 Orca 预览。表格和正文里的原始字节数会显示成 KB／MB 等易读大小。',
    target: 'output-files'
  },
  {
    id: 'session',
    title: '专属会话：停止与手动重置',
    body: '同一个 Bot 在每个协作组各有一份持续专属会话。某个成员正在执行且需要中止时，点它卡片标题行的红色「停止」按钮，只会停止该 Agent 的当前回合。需要另外清空当前协作组上下文时，在详细卡上点「重置此 Bot 上下文」并确认。',
    tip: '停止不会重置上下文，也不影响其他成员或其他协作组的会话；模型切换与上下文重置是独立操作。',
    target: 'session-reset'
  },
  {
    id: 'ready',
    title: '准备好了',
    body: '记住三步：左侧选协作组，顶部选运行模式与子 Agent 策略，右侧看进度、切换模型和调整显示方式。以后忘记操作时，随时点 Bots 标题栏的「+」→「新手引导」重看这张教程，或点右侧面板的「?」。现在可以开始协作。'
  }
]

function clamp(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), Math.max(min, max))
}

/** Place the tour card beside the real control when possible, otherwise above/below or centered. */
export function onboardingCardStyle(
  rect: TourRect | null,
  viewport: { width: number; height: number }
): React.CSSProperties {
  const width = Math.min(340, viewport.width - 24)
  if (!rect || rect.width <= 0) {
    return { left: '50%', top: '50%', transform: 'translate(-50%, -50%)', width, position: 'fixed' }
  }
  const estimatedHeight = 250
  const margin = 14
  const top = clamp(rect.top, 12, viewport.height - estimatedHeight - 12)
  const right = viewport.width - rect.right
  if (right >= width + margin) return { left: rect.right + margin, top, width, position: 'fixed' }
  if (rect.left >= width + margin)
    return { left: rect.left - width - margin, top, width, position: 'fixed' }
  const centered = clamp(rect.left + rect.width / 2 - width / 2, 12, viewport.width - width - 12)
  const below = rect.bottom + margin
  if (below + estimatedHeight <= viewport.height - 12)
    return { left: centered, top: below, width, position: 'fixed' }
  return {
    left: centered,
    top: Math.max(12, rect.top - estimatedHeight - margin),
    width,
    position: 'fixed'
  }
}

/** First-open guided tour for the Agent Collaboration features; reopenable from the help button. */
/** A target must be fully inside the viewport; the first DOM match may belong to an older off-screen turn. */
export function isTourTargetRectVisible(
  rect: Pick<TourRect, 'left' | 'top' | 'right' | 'bottom' | 'width' | 'height'>
): boolean {
  return (
    rect.width >= 4 &&
    rect.height >= 4 &&
    rect.left >= 0 &&
    rect.top >= 4 &&
    rect.right <= window.innerWidth &&
    rect.bottom <= window.innerHeight - 4
  )
}

function visibleTourTarget(anchor: string): Element | null {
  const candidates = Array.from(document.querySelectorAll(`[data-bot-tour="${anchor}"]`))
  return (
    candidates.find((candidate) => {
      const style = window.getComputedStyle(candidate)
      if (style.display === 'none' || style.visibility === 'hidden') return false
      const box = candidate.getBoundingClientRect()
      return isTourTargetRectVisible({
        left: box.left,
        top: box.top,
        right: box.right,
        bottom: box.bottom,
        width: box.width,
        height: box.height
      })
    }) ?? null
  )
}

export function BotGroupOnboardingTour({
  enabled
}: {
  enabled: boolean
}): React.JSX.Element | null {
  const [open, setOpen] = useState(false)
  const [index, setIndex] = useState(0)
  const [rect, setRect] = useState<TourRect | null>(null)
  const [viewport, setViewport] = useState(() => ({
    width: window.innerWidth,
    height: window.innerHeight
  }))
  const autoHandled = useRef(false)
  const step = BOT_GROUP_ONBOARDING_STEPS[index]!

  useEffect(() => {
    if (!enabled || autoHandled.current) return
    autoHandled.current = true
    if (shouldAutoOpenBotGroupOnboarding() || consumePendingBotGroupOnboardingTour()) {
      setIndex(0)
      setOpen(true)
    }
  }, [enabled])

  useEffect(
    () =>
      onOpenBotGroupOnboardingTour(() => {
        consumePendingBotGroupOnboardingTour()
        setIndex(0)
        setOpen(true)
      }),
    []
  )

  useEffect(() => {
    if (!open) return
    const update = (): void => {
      setViewport({ width: window.innerWidth, height: window.innerHeight })
      const element = step.target ? visibleTourTarget(step.target) : null
      if (!element) {
        setRect(null)
        return
      }
      const box = element.getBoundingClientRect()
      setRect({
        left: box.left,
        top: box.top,
        right: box.right,
        bottom: box.bottom,
        width: box.width,
        height: box.height
      })
    }
    update()
    // Targets may mount after async group/session data arrives; keep polling only while the tour is open.
    const timer = window.setInterval(update, 350)
    window.addEventListener('resize', update)
    document.addEventListener('scroll', update, true)
    return () => {
      window.clearInterval(timer)
      window.removeEventListener('resize', update)
      document.removeEventListener('scroll', update, true)
    }
  }, [open, step.target])

  const finish = useCallback((): void => {
    markBotGroupOnboardingSeen()
    setOpen(false)
  }, [])

  useEffect(() => {
    if (!open) return
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') finish()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [open, finish])

  if (!open || !enabled) return null
  const last = index === BOT_GROUP_ONBOARDING_STEPS.length - 1
  const style = onboardingCardStyle(rect, viewport)
  return createPortal(
    <div
      data-bot-onboarding-tour=""
      data-tour-step={step.id}
      className="pointer-events-none fixed inset-0 z-[120]"
    >
      {rect && rect.width > 0 ? (
        <div
          data-bot-tour-highlight={step.target}
          aria-hidden
          className="pointer-events-none fixed rounded-xl border-2 border-amber-400 shadow-[0_0_0_9999px_rgba(0,0,0,0.58)] transition-all duration-200"
          style={{
            left: Math.max(0, rect.left - 5),
            top: Math.max(0, rect.top - 5),
            width: rect.width + 10,
            height: rect.height + 10
          }}
        />
      ) : (
        <div aria-hidden className="fixed inset-0 bg-black/60" />
      )}
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Agent 协作新手教程"
        className="pointer-events-auto max-h-[calc(100vh-24px)] overflow-y-auto rounded-xl border border-border bg-popover p-4 text-popover-foreground shadow-2xl"
        style={style}
      >
        <div className="flex items-start gap-2">
          <span className="mt-0.5 flex size-6 shrink-0 items-center justify-center rounded-md bg-amber-500/15 text-amber-600 dark:text-amber-300">
            <Sparkles aria-hidden className="size-3.5" />
          </span>
          <div className="min-w-0 flex-1">
            <div className="text-[10px] font-medium uppercase tracking-wide text-muted-foreground">
              Agent 协作 · 新手教程
            </div>
            <h2 className="mt-0.5 text-sm font-semibold text-foreground">{step.title}</h2>
          </div>
          <button
            type="button"
            aria-label="跳过教程"
            title="跳过并关闭教程"
            onClick={finish}
            className="rounded p-0.5 text-muted-foreground hover:bg-foreground/5 hover:text-foreground"
          >
            <X aria-hidden className="size-3.5" />
          </button>
        </div>
        <p className="mt-2.5 text-xs leading-5 text-foreground">{step.body}</p>
        {step.tip ? (
          <p className="mt-2 rounded-md bg-muted/60 px-2 py-1.5 text-[11px] leading-4 text-muted-foreground">
            {step.tip}
          </p>
        ) : null}
        <div className="mt-3 flex items-center justify-between gap-2">
          <div
            className="flex items-center gap-1"
            aria-label={`第 ${index + 1} 步，共 ${BOT_GROUP_ONBOARDING_STEPS.length} 步`}
          >
            {BOT_GROUP_ONBOARDING_STEPS.map((candidate, dot) => (
              <span
                key={candidate.id}
                aria-hidden
                className={`h-1.5 rounded-full transition-all ${dot === index ? 'w-4 bg-amber-500' : 'w-1.5 bg-muted-foreground/30'}`}
              />
            ))}
            <span className="ml-1 text-[10px] tabular-nums text-muted-foreground">
              {index + 1} / {BOT_GROUP_ONBOARDING_STEPS.length}
            </span>
          </div>
          <div className="flex items-center gap-1.5">
            {index > 0 ? (
              <button
                type="button"
                onClick={() => setIndex((current) => Math.max(0, current - 1))}
                className="rounded-md border border-border px-2 py-1 text-[11px] text-foreground hover:bg-foreground/5"
              >
                上一步
              </button>
            ) : null}
            <button
              type="button"
              onClick={() => (last ? finish() : setIndex((current) => current + 1))}
              className="rounded-md bg-amber-500 px-2.5 py-1 text-[11px] font-medium text-zinc-950 hover:bg-amber-400"
            >
              {last ? '开始使用' : '下一步'}
            </button>
          </div>
        </div>
      </div>
    </div>,
    document.body
  )
}
