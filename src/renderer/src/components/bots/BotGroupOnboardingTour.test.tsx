// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import {
  BOT_GROUP_ONBOARDING_STEPS,
  BotGroupOnboardingTour,
  isTourTargetRectVisible,
  onboardingCardStyle
} from './BotGroupOnboardingTour'
import {
  markBotGroupOnboardingSeen,
  openBotGroupOnboardingTour,
  resetBotGroupOnboardingForTests
} from './bot-group-onboarding-state'

afterEach(() => {
  cleanup()
  resetBotGroupOnboardingForTests()
})

describe('BotGroupOnboardingTour', () => {
  it('opens once on first enabled visit, advances through all steps and records completion', () => {
    const first = render(<BotGroupOnboardingTour enabled={false} />)
    expect(screen.queryByRole('dialog')).toBeNull()
    first.rerender(<BotGroupOnboardingTour enabled />)
    expect(screen.getByRole('dialog', { name: 'Agent 协作新手教程' })).toBeTruthy()
    expect(screen.getByRole('heading', { name: '欢迎使用 Agent 协作' })).toBeTruthy()
    for (let index = 1; index < BOT_GROUP_ONBOARDING_STEPS.length; index += 1) {
      fireEvent.click(screen.getByRole('button', { name: '下一步' }))
      expect(
        screen.getByRole('heading', { name: BOT_GROUP_ONBOARDING_STEPS[index]!.title })
      ).toBeTruthy()
    }
    expect(screen.queryByRole('button', { name: '下一步' })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: '开始使用' }))
    expect(screen.queryByRole('dialog')).toBeNull()
    const reopened = render(<BotGroupOnboardingTour enabled />)
    expect(reopened.queryByRole('dialog')).toBeNull()
  })

  it('supports going back, skipping and replaying from the help button event', () => {
    render(<BotGroupOnboardingTour enabled />)
    fireEvent.click(screen.getByRole('button', { name: '下一步' }))
    expect(screen.getByRole('heading', { name: '顶部：选择运行模式' })).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: '下一步' }))
    expect(screen.getByRole('heading', { name: '左侧：先选协作组' })).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: '上一步' }))
    fireEvent.click(screen.getByRole('button', { name: '上一步' }))
    expect(screen.getByRole('heading', { name: '欢迎使用 Agent 协作' })).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: '跳过教程' }))
    expect(screen.queryByRole('dialog')).toBeNull()
    act(() => openBotGroupOnboardingTour())
    expect(screen.getByRole('heading', { name: '欢迎使用 Agent 协作' })).toBeTruthy()
  })

  it('does not auto-open when already seen, covers every real feature anchor, and places beside a target when space exists', () => {
    markBotGroupOnboardingSeen()
    const seeded = render(<BotGroupOnboardingTour enabled />)
    expect(seeded.queryByRole('dialog')).toBeNull()
    const anchors = BOT_GROUP_ONBOARDING_STEPS.flatMap((step) => (step.target ? [step.target] : []))
    expect(anchors).toEqual([
      'workflow-mode',
      'sidebar-groups',
      'output-filter',
      'trace-mode',
      'progress-board',
      'card-view',
      'collapse-toggle',
      'output-files',
      'session-reset'
    ])
    expect(
      onboardingCardStyle(
        { left: 60, top: 200, right: 260, bottom: 230, width: 200, height: 30 },
        { width: 1200, height: 800 }
      )
    ).toMatchObject({ left: 274, top: 200, position: 'fixed' })
    expect(
      onboardingCardStyle(
        { left: 990, top: 200, right: 1180, bottom: 230, width: 190, height: 30 },
        { width: 1200, height: 800 }
      )
    ).toMatchObject({ left: 636, top: 200, position: 'fixed' })
    expect(onboardingCardStyle(null, { width: 1200, height: 800 })).toMatchObject({
      left: '50%',
      top: '50%'
    })
    Object.defineProperty(window, 'innerWidth', { value: 1200, configurable: true })
    Object.defineProperty(window, 'innerHeight', { value: 800, configurable: true })
    expect(
      isTourTargetRectVisible({
        left: 100,
        top: 200,
        right: 300,
        bottom: 230,
        width: 200,
        height: 30
      })
    ).toBe(true)
    expect(
      isTourTargetRectVisible({
        left: 100,
        top: -10,
        right: 1500,
        bottom: 160,
        width: 1400,
        height: 170
      })
    ).toBe(false)
    expect(
      isTourTargetRectVisible({
        left: 100,
        top: 790,
        right: 200,
        bottom: 820,
        width: 100,
        height: 30
      })
    ).toBe(false)
    expect(
      isTourTargetRectVisible({
        left: 1100,
        top: 200,
        right: 1300,
        bottom: 230,
        width: 200,
        height: 30
      })
    ).toBe(false)
  })
})
