// @vitest-environment happy-dom
import {
  act,
  cleanup,
  createEvent,
  fireEvent,
  render,
  screen,
  waitFor
} from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { BotGroup } from '../../../../shared/bots/groups/bot-group'
import { BotGroupTaskPool } from './BotGroupTaskPool'
import { requestBotGroupReviewInbox } from './bot-group-review-inbox'
import {
  clearBotGroupMemberSession,
  publishBotGroupMemberSession,
  resetBotGroupMemberSessionStoreForTests
} from './bot-group-member-session'
import {
  clearBotGroupLeadCompletion,
  publishBotGroupLeadCompletion
} from './bot-group-lead-completion'

const pool = vi.hoisted(() => ({
  snapshot: {
    groupId: 'g1',
    announcement: null,
    reads: [],
    tasks: [] as unknown[],
    templates: [],
    cards: [],
    cardDeliveries: [],
    totalProgress: 0,
    updatedAt: 0
  },
  createTask: vi.fn(async () => ({})),
  updateTask: vi.fn(async () => ({})),
  stopTask: vi.fn(async () => ({})),
  deleteTask: vi.fn(async () => ({})),
  askTaskFollowUp: vi.fn(async () => ({})),
  locateTurn: vi.fn(() => true)
}))
vi.mock('./bot-group-collaboration-store', () => ({
  useBotGroupCollaboration: () => ({ snapshot: pool.snapshot, error: undefined }),
  refreshBotGroupCollaboration: vi.fn(),
  collaborationActions: {
    createTask: pool.createTask,
    updateTask: pool.updateTask,
    stopTask: pool.stopTask,
    deleteTask: pool.deleteTask,
    askTaskFollowUp: pool.askTaskFollowUp
  }
}))

const group = { id: 'g1', members: [] } as unknown as BotGroup
afterEach(() => {
  cleanup()
  window.localStorage.clear()
  pool.snapshot.tasks = []
  resetBotGroupMemberSessionStoreForTests()
  clearBotGroupLeadCompletion('g1')
  vi.clearAllMocks()
})

describe('BotGroupTaskPool docked panel', () => {
  it('docks to the right edge, keeps the right edge anchored while resizing from left, and enforces size caps', () => {
    render(<BotGroupTaskPool group={group} members={[]} />)
    fireEvent.click(screen.getByRole('button', { name: /任务池/ }))
    const panel = screen.getByRole('dialog', { name: '本群任务池' })
    expect(panel.getAttribute('aria-modal')).toBe('false')
    expect(panel.className).toContain('fixed')
    expect(panel.style.left).toBe('604px')
    expect(panel.style.top).toBe('56px')
    expect(panel.style.width).toBe('420px')
    expect(panel.style.height).toBe('640px')
    const left = panel.querySelector('[data-task-pool-resize="left"]')!
    expect(left.className).toContain('cursor-ew-resize')
    // Drag the left border inward: width shrinks to its minimum, but right edge stays at 1024.
    fireEvent.mouseDown(left, { button: 0, clientX: 420, clientY: 120 })
    fireEvent.mouseMove(window, { clientX: 500, clientY: 120 })
    expect(panel.style.width).toBe('340px')
    expect(panel.style.left).toBe('684px')
    fireEvent.mouseUp(window)
    // Drag the left border far outward: width stops at the explicit maximum of 760, still anchored at 1024.
    fireEvent.mouseDown(left, { button: 0, clientX: 420, clientY: 120 })
    fireEvent.mouseMove(window, { clientX: -1000, clientY: 120 })
    expect(panel.style.width).toBe('760px')
    expect(panel.style.left).toBe('264px')
    fireEvent.mouseUp(window)
    const bottom = panel.querySelector('[data-task-pool-resize="bottom"]')!
    expect(bottom.className).toContain('cursor-ns-resize')
    // Leave the native scrollbar gutter uncovered so a drag can reach the final task.
    expect(bottom.className).toContain('right-3')
    expect(panel.querySelector('[data-task-pool-scroll]')?.className).toContain('pb-5')
    // Bottom drag up shrinks height without moving the top.
    fireEvent.mouseDown(bottom, { button: 0, clientY: 640 })
    fireEvent.mouseMove(window, { clientY: 560 })
    expect(panel.style.height).toBe('560px')
    fireEvent.mouseUp(window)
    // Huge downward drag is clamped to the available chat bottom (768 - top 56 = 712).
    fireEvent.mouseDown(bottom, { button: 0, clientY: 560 })
    fireEvent.mouseMove(window, { clientY: 1000 })
    expect(panel.style.height).toBe('712px')
    fireEvent.mouseUp(window)
  })
  it('stays open outside while pinned and closes outside after unpin; content scrolls independently', async () => {
    render(<BotGroupTaskPool group={group} members={[]} />)
    fireEvent.click(screen.getByRole('button', { name: /任务池/ }))
    const panel = screen.getByRole('dialog', { name: '本群任务池' })
    const scroller = panel.querySelector('[data-task-pool-scroll]')!
    expect(scroller.className).toContain('overflow-y-auto')
    expect(scroller.className).toContain('overscroll-contain')
    fireEvent.click(screen.getByRole('button', { name: '固定任务池' }))
    expect(
      screen.getByRole('button', { name: '取消固定任务池' }).getAttribute('aria-pressed')
    ).toBe('true')
    fireEvent.pointerDown(document.body)
    expect(screen.queryByRole('dialog', { name: '本群任务池' })).not.toBeNull()
    fireEvent.click(screen.getByRole('button', { name: '取消固定任务池' }))
    fireEvent.pointerDown(document.body)
    await waitFor(() => expect(screen.queryByRole('dialog', { name: '本群任务池' })).toBeNull())
  })
  it('drags freely inside the chat pane, merges into the right region and drags back out', async () => {
    const sidebar = document.createElement('div')
    sidebar.setAttribute('data-bot-collaboration-sidebar', '')
    sidebar.getBoundingClientRect = () =>
      ({
        left: 800,
        top: 0,
        right: 1024,
        bottom: 768,
        width: 224,
        height: 768,
        x: 800,
        y: 0,
        toJSON: () => ({})
      }) as DOMRect
    document.body.appendChild(sidebar)
    render(<BotGroupTaskPool group={group} members={[]} />)
    fireEvent.click(screen.getByRole('button', { name: /任务池/ }))
    let panel = screen.getByRole('dialog', { name: '本群任务池' })
    let handle = panel.querySelector('[data-task-pool-drag-handle]')!
    fireEvent.mouseDown(handle, { button: 0, clientX: 650, clientY: 70 })
    fireEvent.mouseMove(window, { clientX: 500, clientY: 180 })
    expect(panel.getAttribute('data-task-pool-dock')).toBe('floating')
    expect(panel.style.left).toBe('454px')
    expect(panel.style.top).toBe('128px')
    const floatingLeft = panel.querySelector('[data-task-pool-resize="left"]')!
    fireEvent.mouseDown(floatingLeft, { button: 0, clientX: 500, clientY: 300 })
    fireEvent.mouseMove(window, { clientX: 580, clientY: 300 })
    expect(panel.style.width).toBe('340px')
    expect(panel.style.left).toBe('534px')
    fireEvent.mouseUp(window)
    fireEvent.mouseUp(window, { clientX: 500, clientY: 180 })
    handle = panel.querySelector('[data-task-pool-drag-handle]')!
    fireEvent.mouseDown(handle, { button: 0, clientX: 500, clientY: 180 })
    fireEvent.mouseMove(window, { clientX: 850, clientY: 250 })
    expect(screen.getByText('松开并合并到右侧协作区')).toBeTruthy()
    fireEvent.mouseUp(window, { clientX: 850, clientY: 250 })
    await waitFor(() =>
      expect(
        screen.getByRole('dialog', { name: '本群任务池' }).getAttribute('data-task-pool-dock')
      ).toBe('sidebar')
    )
    panel = screen.getByRole('dialog', { name: '本群任务池' })
    expect(sidebar.firstElementChild?.hasAttribute('data-bot-task-pool-slot')).toBe(true)
    expect(sidebar.firstElementChild?.contains(panel)).toBe(true)
    expect(panel.className).toContain('relative')
    handle = panel.querySelector('[data-task-pool-drag-handle]')!
    fireEvent.mouseDown(handle, { button: 0, clientX: 850, clientY: 220 })
    fireEvent.mouseMove(window, { clientX: 500, clientY: 300 })
    expect(
      screen.getByRole('dialog', { name: '本群任务池' }).getAttribute('data-task-pool-dock')
    ).toBe('floating')
    fireEvent.mouseUp(window, { clientX: 500, clientY: 300 })
    panel = screen.getByRole('dialog', { name: '本群任务池' })
    expect(panel.getAttribute('data-task-pool-dock')).toBe('floating')
    expect(panel.className).toContain('fixed')
    await waitFor(() => expect(sidebar.firstElementChild).toBeNull())
    sidebar.remove()
  })

  it('uses themed dropdowns and deletes a task only after explicit confirmation', () => {
    pool.snapshot.tasks = [
      {
        id: 'task-old',
        groupId: 'g1',
        revision: 5,
        title: '待清理的旧任务',
        description: '旧需求',
        status: 'pending',
        assigneeBotId: null,
        progress: 100,
        progressMode: 'rollup',
        weight: 1,
        priority: 'normal',
        parentTaskId: null,
        createdAt: 100,
        updatedAt: 200
      }
    ]
    const members = [
      { id: 'ds', hostId: 'local', name: 'DS' },
      { id: 'qwen', hostId: 'local', name: 'Qwen' }
    ] as unknown as Parameters<typeof BotGroupTaskPool>[0]['members']
    render(<BotGroupTaskPool group={group} members={members} />)
    fireEvent.click(screen.getByRole('button', { name: /任务池/ }))
    const panel = screen.getByRole('dialog', { name: '本群任务池' })
    expect(panel.querySelectorAll('select')).toHaveLength(0)
    expect(panel.querySelectorAll('[data-slot="select-trigger"]')).toHaveLength(2)
    expect(panel.querySelector('input[type="range"]')).toBeNull()
    expect(panel.querySelector('[data-task-progress-mode="rollup"]')?.textContent).toContain(
      '自动汇总'
    )
    expect(panel.querySelector('[role="progressbar"]')?.getAttribute('aria-valuenow')).toBe('100')
    const remove = screen.getByRole('button', { name: '删除任务' })
    fireEvent.click(remove)
    expect(pool.deleteTask).not.toHaveBeenCalled()
    const confirm = screen.getByRole('button', { name: '确认删除任务' })
    fireEvent.click(confirm)
    expect(pool.deleteTask).toHaveBeenCalledWith(group, 'task-old', 5)
  })

  it('glows the task pool trigger and entire panel for a fresh lead completion until acknowledged', () => {
    publishBotGroupLeadCompletion('g1', { operationId: 'lead-final', botName: 'DS' })
    render(<BotGroupTaskPool group={group} members={[]} />)
    const trigger = screen.getByRole('button', { name: /主 Agent 任务已完成/ })
    expect(trigger.getAttribute('data-bot-task-pool-complete')).toBe('true')
    expect(trigger.textContent).toContain('主 Agent 已完成')
    expect(trigger.className).toContain('border-amber-400/80')
    fireEvent.click(trigger)
    const panel = screen.getByRole('dialog', { name: '本群任务池' })
    expect(panel.getAttribute('data-task-pool-completed')).toBe('true')
    expect(panel.className).toContain('ring-amber-400/45')
    expect(panel.textContent).toContain('主 Agent 已完成')
    fireEvent.pointerDown(panel)
    expect(trigger.getAttribute('data-bot-task-pool-complete')).toBe('false')
    expect(panel.getAttribute('data-task-pool-completed')).toBe('false')
    expect(panel.querySelector('[data-task-pool-complete-badge]')).toBeNull()
  })

  it('lets the owner ask the responsible Agent a follow-up question during acceptance', async () => {
    const panelReview = () => screen.getByRole('dialog', { name: '本群任务池' })
    pool.askTaskFollowUp.mockResolvedValue({})
    pool.snapshot.tasks = [
      {
        id: 'task-review',
        groupId: 'g1',
        revision: 7,
        title: '交付设计说明',
        description: '说明方案取舍',
        status: 'review',
        assigneeBotId: 'bot-codex',
        progress: 100,
        weight: 1,
        priority: 'normal',
        parentTaskId: 'task-parent',
        createdAt: 100,
        updatedAt: 200,
        review: {
          messageId: 'task-review:task-review:7',
          operationId: 'task-review:task-review:7',
          summary:
            '## 交付说明\n\n已交付接口说明、测试报告与验证命令。\n\n### 详细实现\n\n- 统一异常映射\n- 保留错误码兼容\n\n```text\n8 passed (8 tests)\n```',
          artifacts: [
            { path: 'D:\\\\work\\\\delivery\\\\report.md', kind: 'file' },
            { path: 'D:\\\\work\\\\delivery\\\\screenshots', kind: 'directory' },
            { path: 'https://example.test/run/42', kind: 'url' }
          ],
          submittedAt: 200
        }
      }
    ]
    render(
      <BotGroupTaskPool
        group={group}
        members={[{ id: 'bot-codex', name: 'Codex' }] as never}
        onLocateTurn={pool.locateTurn}
      />
    )
    fireEvent.click(screen.getByRole('button', { name: /任务池/ }))
    expect(screen.getByRole('button', { name: '验收通过' })).toBeTruthy()
    expect(screen.getByText(/已交付接口说明、测试报告与验证命令/)).toBeTruthy()
    const created = panelReview().querySelector('[data-task-created-at]') as HTMLTimeElement
    expect(created.getAttribute('data-task-created-at')).toBe('100')
    expect(created.textContent).toMatch(/^创建于 \d{4}-\d{2}-\d{2} \d{2}:\d{2}$/)
    expect(created.title).toMatch(/^创建时间：\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/)
    const details = panelReview().querySelector('[data-task-review-summary]') as HTMLDetailsElement
    expect(details.open).toBe(false)
    expect(details.querySelector('[data-task-review-artifact-count]')?.textContent).toContain('3')
    expect(details.querySelector('[data-task-review-report]')?.textContent).toContain('详细实现')
    expect(details.querySelector('[data-task-review-report]')?.textContent).toContain(
      '8 passed (8 tests)'
    )
    details.open = true
    expect(details.querySelector('[data-task-review-artifacts]')?.textContent).toContain(
      'report.md'
    )
    expect(details.querySelector('[data-task-review-artifacts]')?.textContent).toContain(
      'screenshots'
    )
    expect(details.querySelector('[data-task-review-artifacts]')?.textContent).toContain(
      'https://example.test/run/42'
    )
    expect(details.textContent).toContain('关联文件与链接')
    fireEvent.click(screen.getByRole('button', { name: '定位验收内容' }))
    expect(pool.locateTurn).toHaveBeenCalledWith('task-review:task-review:7')
    fireEvent.click(screen.getByRole('button', { name: '追加询问' }))
    fireEvent.change(screen.getByLabelText('追加询问 交付设计说明'), {
      target: { value: '为什么选这个方案？' }
    })
    fireEvent.click(screen.getByRole('button', { name: '发送给 Codex' }))
    await waitFor(() =>
      expect(pool.askTaskFollowUp).toHaveBeenCalledWith(
        group,
        'task-review',
        7,
        '为什么选这个方案？'
      )
    )
  })

  it('shows an orange pending-review badge and filters the task pool to acceptance items', () => {
    const task = (id: string, title: string, status: string, assigneeBotId: string) => ({
      id,
      groupId: 'g1',
      revision: 1,
      title,
      description: '',
      status,
      assigneeBotId,
      progress: status === 'review' ? 100 : 40,
      weight: 1,
      priority: 'normal',
      parentTaskId: null,
      createdAt: 1,
      updatedAt: 2
    })
    pool.snapshot.tasks = [
      task('review-a', '验收 A', 'review', 'bot-codex'),
      task('review-b', '验收 B', 'review', 'bot-claude'),
      task('working-c', '执行中任务 C', 'in_progress', 'bot-codex')
    ]
    const members = [
      { id: 'bot-codex', name: 'Codex' },
      { id: 'bot-claude', name: 'Claude' }
    ] as never
    render(<BotGroupTaskPool group={group} members={members} />)
    const trigger = screen.getByRole('button', { name: /任务池：0\/3 已完成，2 项待验收/ })
    expect(trigger.querySelector('[data-task-pool-review-badge]')?.textContent).toBe('2')
    fireEvent.click(trigger)
    const panel = screen.getByRole('dialog', { name: '本群任务池' })
    expect(panel.textContent).toContain('执行中任务 C')
    // Manual/legacy review records without an Agent-submitted anchor must not offer a broken locator.
    expect(screen.queryByRole('button', { name: '定位验收内容' })).toBeNull()
    expect(panel.querySelector('[data-task-review-manual]')?.textContent).toContain(
      '主人手动提交验收'
    )
    fireEvent.click(screen.getByRole('button', { name: /^待验收 2$/ }))
    expect(panel.textContent).toContain('验收 A')
    expect(panel.textContent).toContain('验收 B')
    expect(panel.textContent).not.toContain('执行中任务 C')
    fireEvent.click(screen.getByRole('button', { name: '全部 3' }))
    expect(panel.textContent).toContain('执行中任务 C')
  })

  it('opens the acceptance inbox prefiltered to the Agent whose Needs-you badge was clicked', () => {
    const task = (id: string, title: string, assigneeBotId: string) => ({
      id,
      groupId: 'g1',
      revision: 1,
      title,
      description: '',
      status: 'review',
      assigneeBotId,
      progress: 100,
      weight: 1,
      priority: 'normal',
      parentTaskId: null,
      createdAt: 1,
      updatedAt: 2
    })
    pool.snapshot.tasks = [
      task('review-a', 'Codex 的验收任务', 'bot-codex'),
      task('review-b', 'Claude 的验收任务', 'bot-claude')
    ]
    const members = [
      { id: 'bot-codex', name: 'Codex' },
      { id: 'bot-claude', name: 'Claude' }
    ] as never
    render(<BotGroupTaskPool group={group} members={members} />)
    expect(screen.queryByRole('dialog', { name: '本群任务池' })).toBeNull()
    act(() => requestBotGroupReviewInbox('g1', 'bot-codex'))
    const panel = screen.getByRole('dialog', { name: '本群任务池' })
    expect(panel.querySelector('[data-task-pool-review-assignee]')?.textContent).toContain(
      '仅 Codex 负责的任务'
    )
    expect(panel.textContent).toContain('Codex 的验收任务')
    expect(panel.textContent).not.toContain('Claude 的验收任务')
    fireEvent.click(screen.getByRole('button', { name: '查看全部待验收' }))
    expect(panel.textContent).toContain('Claude 的验收任务')
  })

  it('shows durable in-progress work as waiting to continue until the assignee session is actually working', async () => {
    pool.snapshot.tasks = [
      {
        id: 'task-live-status',
        groupId: 'g1',
        revision: 2,
        title: '需要继续执行的持久任务',
        description: '',
        status: 'in_progress',
        assigneeBotId: 'bot-codex',
        progress: 40,
        weight: 1,
        priority: 'normal',
        parentTaskId: null,
        createdAt: 1,
        updatedAt: 2
      }
    ]
    const liveGroup = {
      id: 'g1',
      members: [{ botId: 'bot-codex', sessionId: 'seat-codex' }]
    } as unknown as Parameters<typeof BotGroupTaskPool>[0]['group']
    const members = [{ id: 'bot-codex', name: 'Codex', paused: false }] as never
    render(<BotGroupTaskPool group={liveGroup} members={members} />)
    fireEvent.click(screen.getByRole('button', { name: /任务池/ }))
    const panel = screen.getByRole('dialog', { name: '本群任务池' })
    const row = () => panel.querySelector('[data-group-task="task-live-status"]')!
    expect(row().getAttribute('data-task-status')).toBe('in_progress')
    expect(row().getAttribute('data-task-activity')).toBe('待继续')
    expect(row().querySelector('[data-task-activity-label]')?.textContent).toBe('待继续')
    expect(panel.querySelector('[data-task-pool-live-count]')?.textContent).toBe('执行中 0')
    expect(panel.querySelector('[data-task-pool-idle-count]')?.textContent).toBe('待继续 1')

    await act(async () => {
      publishBotGroupMemberSession({
        sessionId: 'seat-codex',
        agent: 'dsh',
        status: 'ready',
        isWorking: true,
        context: null,
        compactions: 0,
        latestCompaction: null,
        canReset: false,
        busy: true
      })
    })
    expect(row().getAttribute('data-task-status')).toBe('in_progress')
    expect(row().getAttribute('data-task-activity')).toBe('执行中')
    expect(row().querySelector('[data-task-activity-label]')?.textContent).toBe('执行中')
    await waitFor(() =>
      expect(panel.querySelector('[data-task-pool-live-count]')?.textContent).toBe('执行中 1')
    )
    expect(panel.querySelector('[data-task-pool-idle-count]')).toBeNull()

    await act(async () => clearBotGroupMemberSession('seat-codex'))
    expect(row().getAttribute('data-task-activity')).toBe('待继续')
    await waitFor(() =>
      expect(panel.querySelector('[data-task-pool-live-count]')?.textContent).toBe('执行中 0')
    )
  })

  it('retries a completed leaf task through the supported claimed path without offering retry on a rollup parent', async () => {
    const task = (id: string, extra: Record<string, unknown> = {}) => ({
      id,
      groupId: 'g1',
      revision: 4,
      title: id === 'leaf' ? '交付物：接口设计' : '统筹父任务',
      description: '',
      status: 'done',
      assigneeBotId: 'bot-codex',
      progress: 100,
      weight: 1,
      priority: 'normal',
      parentTaskId: id === 'leaf' ? 'parent' : null,
      createdAt: 1,
      updatedAt: 2,
      completedAt: 2,
      ...extra
    })
    pool.snapshot.tasks = [
      task('leaf'),
      task('parent', { assigneeBotId: 'bot-ds', progressMode: 'rollup' })
    ]
    render(
      <BotGroupTaskPool
        group={group}
        members={
          [
            { id: 'bot-codex', name: 'Codex' },
            { id: 'bot-ds', name: 'DS' }
          ] as never
        }
      />
    )
    fireEvent.click(screen.getByRole('button', { name: /任务池/ }))
    const panel = screen.getByRole('dialog', { name: '本群任务池' })
    const leaf = panel.querySelector('[data-group-task="leaf"]')!
    const parent = panel.querySelector('[data-group-task="parent"]')!
    const retry = [...leaf.querySelectorAll('button')].find((button) =>
      button.textContent?.includes('重试')
    )
    expect(retry).toBeTruthy()
    expect(
      [...parent.querySelectorAll('button')].some((button) => button.textContent?.includes('重试'))
    ).toBe(false)
    fireEvent.click(retry!)
    await waitFor(() =>
      expect(pool.updateTask).toHaveBeenCalledWith(group, 'leaf', 4, { status: 'claimed' })
    )
  })

  it('sends a follow-up on Enter, keeps Shift+Enter for newlines and ignores IME confirmation', async () => {
    pool.askTaskFollowUp.mockResolvedValue({})
    pool.snapshot.tasks = [
      {
        id: 'task-followup-keys',
        groupId: 'g1',
        revision: 5,
        title: '交付说明',
        description: '',
        status: 'review',
        assigneeBotId: 'bot-codex',
        progress: 100,
        weight: 1,
        priority: 'normal',
        parentTaskId: null,
        createdAt: 100,
        updatedAt: 200,
        review: {
          messageId: 'task-review:task-followup-keys:5',
          operationId: 'task-review:task-followup-keys:5',
          summary: '已完成',
          submittedAt: 200
        }
      }
    ]
    render(
      <BotGroupTaskPool group={group} members={[{ id: 'bot-codex', name: 'Codex' }] as never} />
    )
    fireEvent.click(screen.getByRole('button', { name: /任务池/ }))
    fireEvent.click(screen.getByRole('button', { name: '追加询问' }))
    const textarea = screen.getByLabelText('追加询问 交付说明')
    fireEvent.change(textarea, { target: { value: '第一行' } })
    expect(screen.getByText(/Enter 发送 · Shift\+Enter 换行/)).toBeTruthy()

    const newline = createEvent.keyDown(textarea, { key: 'Enter', shiftKey: true })
    fireEvent(textarea, newline)
    expect(newline.defaultPrevented).toBe(false)
    const composing = createEvent.keyDown(textarea, { key: 'Enter', keyCode: 229 })
    fireEvent(textarea, composing)
    expect(composing.defaultPrevented).toBe(false)
    expect(pool.askTaskFollowUp).not.toHaveBeenCalled()

    const enter = createEvent.keyDown(textarea, { key: 'Enter', shiftKey: false })
    fireEvent(textarea, enter)
    expect(enter.defaultPrevented).toBe(true)
    await waitFor(() =>
      expect(pool.askTaskFollowUp).toHaveBeenCalledWith(group, 'task-followup-keys', 5, '第一行')
    )
  })
})
