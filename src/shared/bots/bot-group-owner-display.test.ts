import { describe, expect, it } from 'vitest'
import { botGroupOwnerVisibleText } from './bot-group-owner-display'

const taskNotice = [
  '〔本群任务池 · 主 Agent 统筹〕',
  '统筹任务：统筹：修复发布',
  'taskId：abc · revision：1',
  '〔任务池指令结束〕'
].join('\n')
const announcement = [
  '〔本群公告 v1 · 仅首次阅读〕本群公告',
  '不要直接发布',
  '〔公告结束，以下是本轮任务〕'
].join('\n')
const cards = [
  '〔本群公开协作卡 · 仅首次或更新后发送〕',
  '成员：DS',
  '职责：主 Agent',
  '〔协作卡结束〕'
].join('\n')

describe('owner-visible group message text', () => {
  it('shows only the typed request when task, announcement and public-card context were prepended', () => {
    const typed = 'github上新建一个仓库，上传应用并发布 pre-release'
    const stored = [
      taskNotice,
      announcement,
      '',
      cards,
      '@DS 〔主 Agent 统筹〕请先拆解任务、协调成员完成后验收。\n' + typed
    ].join('\n')
    expect(botGroupOwnerVisibleText(stored)).toBe(typed)
  })

  it('removes discussion notices, mentions and strict workflow wrappers while keeping the owner wording and mentions', () => {
    const typed = '@DS 版本号应更新，顺便检查 @规格起草 的说明'
    expect(botGroupOwnerVisibleText('@everyone ' + announcement + '\n' + typed)).toBe(typed)
    expect(botGroupOwnerVisibleText('@DS 〔严格省流·允许子Agent〕只由你对外回答。\n' + typed)).toBe(
      typed
    )
    expect(
      botGroupOwnerVisibleText('@everyone 〔成员自主认领〕请先说明准备认领的部分。\n' + typed)
    ).toBe(typed)
  })

  it('leaves ordinary command and question text untouched', () => {
    expect(botGroupOwnerVisibleText('/compact')).toBe('/compact')
    expect(botGroupOwnerVisibleText('这个问题怎么处理？')).toBe('这个问题怎么处理？')
    // Reserved wrapper openers with no closing marker are treated as clipped internal context, not prose.
    const reservedOpener = '〔本群任务池 · 主 Agent 统筹〕只是我的普通问题'
    expect(botGroupOwnerVisibleText(reservedOpener)).toBe('')
  })

  it('never exposes a clipped preview that ends inside an injected wrapper', () => {
    expect(botGroupOwnerVisibleText(taskNotice.slice(0, 80))).toBe('')
    expect(botGroupOwnerVisibleText(taskNotice + '\n' + announcement.slice(0, 70))).toBe('')
    expect(botGroupOwnerVisibleText('@DS 〔主 Agent 统筹〕被截断')).toBe('')
  })

  it('shows only the owner question for an acceptance follow-up, preserving its multiline text', () => {
    const question =
      '第一行：请说明为什么这样取舍。\n第二行：另外检查旧版本兼容性。\n\n- 保留项目符号'
    const stored = [
      '@DS 〔验收追加询问〕',
      '用户对任务「统筹：需要应用内推送更新功能，现在这个版本可以直接推送到之前的旧版吗？」提出追加询问：',
      question,
      '',
      '请你与用户讨论并自主做出决策。需要补充信息时直接在群里回复用户；形成决策后运行：',
      'orca bot task follow-up --task 27fa --revision <从 orca bot tasks 读取的最新 revision> --decision "你的决策与理由"',
      '系统会把决策自动上报给主 Agent 并触发后续跟进。不要直接将任务标记为 done。'
    ].join('\n')
    expect(botGroupOwnerVisibleText(stored)).toBe(question)
    const compact = stored.replace(/\s+/g, ' ').trim()
    expect(botGroupOwnerVisibleText(compact)).toBe(question.replace(/\s+/g, ' '))
    expect(botGroupOwnerVisibleText(compact.slice(0, compact.indexOf('请你与用户讨论')))).toBe('')
  })
})

describe('multi-lead owner-visible group message text', () => {
  it('strips several contiguous @lead prefixes and the multi-lead coordinator wrapper', () => {
    const typed = '@DS 请汇总并保留这个 @Codex 提醒，顺便看 @everyone 的说明'
    const multiLead = `@DS @Codex 〔主 Agent 统筹 · 多主协同〕多主协同/交叉核验：各自独立拆解并互相核验关键结论，主汇总需标注分歧。可调用自己的原生子 Agent 并行处理子任务，结果由你核验并代表你汇报。
${typed}`
    expect(botGroupOwnerVisibleText(multiLead)).toBe(typed)
    expect(
      botGroupOwnerVisibleText(`@DS @Codex @Claude 〔主 Agent 统筹〕请先拆解任务。
${typed}`)
    ).toBe(typed)
    expect(
      botGroupOwnerVisibleText(`@DS @Codex 〔严格省流·允许子Agent〕只由你对外回答。
${typed}`)
    ).toBe(typed)
    expect(
      botGroupOwnerVisibleText(`@DS @Codex 〔成员自主认领〕请先说明准备认领的部分。
${typed}`)
    ).toBe(typed)
    expect(
      botGroupOwnerVisibleText(`@DS @Codex 〔并行评比〕请各自独立完成同一任务。
${typed}`)
    ).toBe(typed)
  })

  it('still strips legacy single-lead wrappers and leaves ordinary consecutive mentions untouched', () => {
    const typed = '@DS 请检查这个问题'
    expect(
      botGroupOwnerVisibleText(`@DS 〔主 Agent 统筹〕请先拆解任务、明确负责人和交付顺序。
${typed}`)
    ).toBe(typed)
    expect(
      botGroupOwnerVisibleText(`@DS 〔严格省流〕只由你直接回答。
${typed}`)
    ).toBe(typed)
    expect(botGroupOwnerVisibleText('@DS @Codex 请一起看这个问题')).toBe(
      '@DS @Codex 请一起看这个问题'
    )
  })

  it('never exposes a clipped multi-lead wrapper as an owner preview', () => {
    expect(
      botGroupOwnerVisibleText('@DS @Codex 〔主 Agent 统筹 · 多主协同〕多主协同/交叉核验：被截断')
    ).toBe('')
    expect(
      botGroupOwnerVisibleText('@DS @Codex 〔严格省流·允许子Agent〕只由你对外回答。被截断')
    ).toBe('')
  })
})
