// Internal context is still stored and delivered to Agents. The owner's wall of text is display-only.
const INJECTED_BLOCKS = [
  /^〔本群任务池 · (?:主 Agent 统筹|已自动登记)〕[\s\S]*?〔任务池指令结束〕[ \t]*(?:\r?\n|$)/,
  /^(?:@\S+[ \t]+)*(?=〔本群公告 v\d+ · 仅首次阅读〕)〔本群公告 v\d+ · 仅首次阅读〕[\s\S]*?〔公告结束，以下是本轮任务〕[ \t]*(?:\r?\n|$)/,
  /^(?:@\S+[ \t]+)*(?=〔本群公开协作卡 · 仅首次或更新后发送〕)〔本群公开协作卡 · 仅首次或更新后发送〕[\s\S]*?〔协作卡结束〕[ \t]*(?:\r?\n|$)/
]
const WORKFLOW_PREFIXES = [
  // Lead mode may address one or several leads with consecutive mentions; single-lead rooms keep one.
  /^(?:@\S+[ \t]+)+〔主 Agent 统筹(?: · 多主协同)?〕[^\n]*\n/,
  /^(?:@\S+[ \t]+)+〔成员自主认领〕[^\n]*\n/,
  /^(?:@\S+[ \t]+)+〔并行评比〕[^\n]*\n/,
  /^(?:@\S+[ \t]+)+〔严格省流(?:·允许子Agent)?〕[^\n]*\n/
]

/** What the owner actually typed, without orchestration blocks prepended by this renderer. */
export function botGroupOwnerVisibleText(text: string): string {
  // Acceptance follow-up is stored as a synthetic owner post addressed to the responsible member.
  // Its only owner-authored part is the question between the generated heading and instructions.
  const followUp = /^(?:@\S+[ \t]+)+〔验收追加询问〕\n用户对任务「[^\n]*」提出追加询问：\n/.exec(
    text
  )
  if (followUp) {
    const rest = text.slice(followUp[0].length)
    const footer = rest.lastIndexOf('\n\n请你与用户讨论并自主做出')
    if (footer >= 0 && /^\n\n请你与用户讨论并自主做出(?:决策|决定)。/.test(rest.slice(footer))) {
      return rest.slice(0, footer)
    }
  }
  // Older sidebar previews collapsed whitespace and clipped the post. Recover just the question when its end survived.
  const compact =
    /^(?:@\S+[ \t]+)+〔验收追加询问〕[ \t]+用户对任务「[\s\S]*?」提出追加询问：[ \t]*([\s\S]*?)[ \t]+请你与用户讨论并自主做出(?:决策|决定)。/.exec(
      text
    )
  if (compact?.[1]) return compact[1]
  let visible = text
  let stripped = true
  while (stripped) {
    stripped = false
    for (const pattern of INJECTED_BLOCKS) {
      const match = pattern.exec(visible)
      if (!match) continue
      visible = visible.slice(match[0].length).replace(/^(?:[ \t]*\r?\n)+/, '')
      stripped = true
      break
    }
  }
  for (const pattern of WORKFLOW_PREFIXES) {
    const match = pattern.exec(visible)
    if (!match) continue
    visible = visible.slice(match[0].length)
    break
  }
  // Preview columns clip the stored prompt before its closing marker; never leak half a wrapper as preview.
  if (
    /^(?:〔本群任务池 · |(?:@\S+[ \t]+)*〔本群公告 v\d+ · 仅首次阅读〕|(?:@\S+[ \t]+)*〔本群公开协作卡 · |(?:@\S+[ \t]+)+〔(?:主 Agent 统筹(?: · 多主协同)?|严格省流(?:·允许子Agent)?|成员自主认领|并行评比)〕|(?:@\S+[ \t]+)+〔验收追加询问〕)/.test(
      visible
    )
  )
    return ''
  return visible
}
