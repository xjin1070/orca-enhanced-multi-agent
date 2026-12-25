// @vitest-environment happy-dom
/* eslint-disable react/jsx-no-constructed-context-values -- Test-local provider fixtures intentionally use inline context values. */
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { BotGroupPromptTemplate } from '../../../../shared/bots/bot-group-collaboration'
import { GroupPromptTemplatesContext } from './group-prompt-templates'
import { PromptShelf, type PromptShelfInput } from './PromptShelf'
import {
  PROMPT_SHELF_STORAGE_KEY,
  createPromptSnippet,
  filterPromptSnippets,
  insertPromptAtDraft,
  loadPromptShelf,
  normalizePromptShelf,
  parsePromptTags,
  savePromptShelf,
  updatePromptSnippet,
  type PromptSnippet
} from './prompt-shelf-store'

function memoryStorage() {
  const values = new Map<string, string>()
  return {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => {
      values.set(key, value)
    }
  }
}

afterEach(() => {
  cleanup()
  window.localStorage.clear()
})

describe('prompt shelf store', () => {
  it('seeds once, persists an intentionally empty shelf and validates corrupted storage', () => {
    const storage = memoryStorage()
    const first = loadPromptShelf(storage, 100)
    expect(first.loadError).toBe(false)
    expect(first.snippets.map((snippet) => snippet.title)).toEqual([
      '继续上次进度',
      '代码审查',
      '先给方案',
      '精简回答'
    ])
    expect(savePromptShelf(storage, [])).toBe(true)
    expect(loadPromptShelf(storage, 200).snippets).toEqual([])
    storage.setItem(PROMPT_SHELF_STORAGE_KEY, 'not json')
    expect(loadPromptShelf(storage, 200)).toMatchObject({
      snippets: [],
      loadError: true,
      storageError: false
    })
    expect(normalizePromptShelf({ version: 2, snippets: [] })).toBeNull()
  })

  it('enforces field limits, normalizes tags, searches content and orders pinned prompts first', () => {
    const snippet = createPromptSnippet(
      {
        title: '  A'.repeat(80),
        content: '  hello  ',
        tags: ['#Code', 'Code', ' ', 'a', 'b', 'c', 'd', 'e'],
        pinned: false
      },
      10
    )
    expect(snippet.title).toHaveLength(60)
    expect(snippet.content).toBe('hello')
    expect(snippet.tags).toEqual(['Code', 'a', 'b', 'c', 'd'])
    expect(parsePromptTags('代码审查, 重构，重构\n#UI')).toEqual(['代码审查', '重构', 'UI'])
    const pinned = updatePromptSnippet(
      [snippet],
      snippet.id,
      { title: 'Pinned', content: 'Needle inside', tags: ['Focus'], pinned: true },
      20
    )[0]!
    const other = createPromptSnippet(
      { title: 'Other', content: 'plain', tags: [], pinned: false },
      30
    )
    expect(filterPromptSnippets([other, pinned], 'needle', null).map((item) => item.title)).toEqual(
      ['Pinned']
    )
    expect(filterPromptSnippets([other, pinned], '', 'Focus').map((item) => item.title)).toEqual([
      'Pinned'
    ])
    expect(filterPromptSnippets([other, pinned], '', null).map((item) => item.title)).toEqual([
      'Pinned',
      'Other'
    ])
  })

  it('inserts as its own paragraph without sending, preserving surrounding text and replacing a selection', () => {
    expect(insertPromptAtDraft('', 'Prompt', 0, 0)).toEqual({ draft: 'Prompt', caret: 6 })
    expect(insertPromptAtDraft('hello', 'Prompt', 5, 5)).toEqual({
      draft: 'hello\n\nPrompt',
      caret: 13
    })
    expect(insertPromptAtDraft('helloworld', 'Prompt', 5, 5)).toEqual({
      draft: 'hello\n\nPrompt\n\nworld',
      caret: 13
    })
    expect(insertPromptAtDraft('hello\n', 'Prompt', 6, 6)).toEqual({
      draft: 'hello\n\nPrompt',
      caret: 13
    })
    expect(insertPromptAtDraft('abcdef', 'Prompt', 2, 4)).toEqual({
      draft: 'ab\n\nPrompt\n\nef',
      caret: 10
    })
  })
})

function makeInput(initial: string): PromptShelfInput {
  return {
    value: initial,
    disabled: false,
    selectionStart: initial.length,
    selectionEnd: initial.length,
    focus: vi.fn<() => void>(),
    setSelectionRange(start: number, end: number) {
      this.selectionStart = start
      this.selectionEnd = end
    }
  }
}

describe('PromptShelf native component', () => {
  it('searches, inserts at the captured caret without sending, and rejects insertion after the draft changes', () => {
    const input = makeInput('hello')
    render(<PromptShelf draft="hello" inputRef={{ current: input }} />)
    const trigger = document.querySelector<HTMLButtonElement>('[data-prompt-shelf-trigger]')!
    expect(document.querySelector('[data-prompt-shelf-count]')?.textContent).toBe('4')
    fireEvent.click(trigger)
    expect(screen.getByRole('dialog')).toBeTruthy()
    fireEvent.change(document.querySelector('[data-prompt-shelf-search]')!, {
      target: { value: '审查' }
    })
    expect(document.querySelectorAll('[data-prompt-shelf-item]')).toHaveLength(1)
    fireEvent.click(document.querySelector('[data-prompt-shelf-insert]')!)
    expect(input.value).toMatch(/^hello\n\n请审查当前改动/)
    expect(input.selectionStart).toBe(input.value.length)
    expect(input.focus).toHaveBeenCalled()
    expect(document.querySelector('[data-prompt-shelf-modal]')).toBeNull()
    expect(document.querySelector('[data-prompt-shelf-notice]')?.textContent).toMatch(
      /已插入|Inserted into/
    )
    // Reopen: the shelf now snapshots the inserted draft. An external edit invalidates that snapshot.
    fireEvent.click(trigger)
    input.value = 'typed elsewhere'
    fireEvent.click(document.querySelector('[data-prompt-shelf-insert]')!)
    expect(input.value).toBe('typed elsewhere')
    expect(document.querySelector('[data-prompt-shelf-modal]')).not.toBeNull()
    expect(document.querySelector('[data-prompt-shelf-notice]')?.textContent).toMatch(
      /草稿刚刚有变化|draft changed/
    )
  })

  it('creates a pinned prompt locally, exposes a shortcut chip and inserts the shortcut without sending', () => {
    const input = makeInput('')
    render(<PromptShelf draft="" inputRef={{ current: input }} />)
    fireEvent.click(document.querySelector('[data-prompt-shelf-trigger]')!)
    fireEvent.click(document.querySelector('[data-prompt-shelf-new]')!)
    fireEvent.click(document.querySelector('[data-prompt-shelf-save]')!)
    expect(screen.getByRole('alert').textContent).toMatch(/请填写标题|Add a title/)
    fireEvent.change(document.querySelector('[data-prompt-shelf-title]')!, {
      target: { value: '群任务验收' }
    })
    fireEvent.change(document.querySelector('[data-prompt-shelf-content]')!, {
      target: { value: '只返回结果、证据和未完成项。' }
    })
    fireEvent.change(document.querySelector('[data-prompt-shelf-tags]')!, {
      target: { value: '协作, 验收' }
    })
    fireEvent.click(document.querySelector<HTMLInputElement>('input[type=checkbox]')!)
    fireEvent.click(document.querySelector('[data-prompt-shelf-save]')!)
    const stored = JSON.parse(window.localStorage.getItem(PROMPT_SHELF_STORAGE_KEY)!) as {
      snippets: PromptSnippet[]
    }
    expect(stored.snippets.find((snippet) => snippet.title === '群任务验收')).toMatchObject({
      pinned: true,
      tags: ['协作', '验收']
    })
    expect(document.querySelector('[data-prompt-shelf-shortcut]')?.textContent).toContain(
      '群任务验收'
    )
    fireEvent.click(document.querySelector('[data-prompt-shelf-close]')!)
    fireEvent.click(document.querySelector('[data-prompt-shelf-shortcut]')!)
    expect(input.value).toBe('只返回结果、证据和未完成项。')
    expect(document.querySelector('[data-prompt-shelf-notice]')?.textContent).toMatch(
      /已插入|Inserted into/
    )
  })
})

describe('PromptShelf group shared templates', () => {
  const groupTemplates: BotGroupPromptTemplate[] = [
    {
      id: 't1',
      groupId: 'g1',
      revision: 3,
      title: '本群交付',
      content: '只返回结果、证据和未完成项。',
      tags: ['交付'],
      pinned: true,
      createdAt: 1,
      updatedAt: 2
    },
    {
      id: 't2',
      groupId: 'g1',
      revision: 1,
      title: '本群评审',
      content: '先列阻塞问题。',
      tags: ['评审'],
      pinned: false,
      createdAt: 1,
      updatedAt: 1
    }
  ]

  it('keeps group templates in their own tab and gives ordinary members read-only insert without touching personal storage', () => {
    const input = makeInput('hello')
    const save = vi.fn(async () => true)
    const remove = vi.fn(async () => true)
    const contextValue = { groupId: 'g1', templates: groupTemplates, canEdit: false, save, remove }
    render(
      <GroupPromptTemplatesContext.Provider value={contextValue}>
        <PromptShelf draft="hello" inputRef={{ current: input }} />
      </GroupPromptTemplatesContext.Provider>
    )
    fireEvent.click(document.querySelector('[data-prompt-shelf-trigger]')!)
    expect(document.querySelector('[data-prompt-shelf-tab="personal"]')?.textContent).toContain('4')
    expect(document.querySelector('[data-prompt-shelf-tab="group"]')?.textContent).toContain('2')
    fireEvent.click(document.querySelector('[data-prompt-shelf-tab="group"]')!)
    expect(document.querySelector('[data-group-templates-panel]')).toBeTruthy()
    expect(document.querySelector('[data-group-templates-readonly]')).toBeTruthy()
    expect(document.querySelectorAll('[data-group-template-item]')).toHaveLength(2)
    expect(document.querySelector('[data-group-templates-new]')).toBeNull()
    expect(document.querySelector('[data-group-template-edit]')).toBeNull()
    expect(document.querySelector('[data-group-template-delete]')).toBeNull()
    expect(document.querySelector('[data-group-template-pin]')).toBeNull()
    fireEvent.change(document.querySelector('[data-group-templates-search]')!, {
      target: { value: '交付' }
    })
    expect(document.querySelectorAll('[data-group-template-item]')).toHaveLength(1)
    fireEvent.click(document.querySelector('[data-group-template-insert]')!)
    expect(input.value).toBe('hello\n\n只返回结果、证据和未完成项。')
    expect(save).not.toHaveBeenCalled()
    expect(remove).not.toHaveBeenCalled()
    expect(window.localStorage.getItem(PROMPT_SHELF_STORAGE_KEY)).toBeNull()
  })

  it('lets the owner create and edit group templates through the group API without writing them into the personal shelf', async () => {
    const input = makeInput('')
    const save = vi.fn(async () => true)
    const remove = vi.fn(async () => true)
    const contextValue = { groupId: 'g1', templates: groupTemplates, canEdit: true, save, remove }
    render(
      <GroupPromptTemplatesContext.Provider value={contextValue}>
        <PromptShelf draft="" inputRef={{ current: input }} />
      </GroupPromptTemplatesContext.Provider>
    )
    fireEvent.click(document.querySelector('[data-prompt-shelf-trigger]')!)
    fireEvent.click(document.querySelector('[data-prompt-shelf-tab="group"]')!)
    expect(document.querySelector('[data-group-templates-readonly]')).toBeNull()
    fireEvent.click(document.querySelector('[data-group-templates-new]')!)
    fireEvent.click(document.querySelector('[data-group-template-save]')!)
    expect(screen.getByRole('alert').textContent).toMatch(/请填写模板标题|Add a template title/)
    fireEvent.change(document.querySelector('[data-group-template-title]')!, {
      target: { value: '群规范' }
    })
    fireEvent.change(document.querySelector('[data-group-template-content]')!, {
      target: { value: '按验收标准逐项汇报。' }
    })
    fireEvent.change(document.querySelector('[data-group-template-tags]')!, {
      target: { value: '协作, 验收' }
    })
    fireEvent.click(document.querySelector('[data-group-template-save]')!)
    await waitFor(() => expect(save).toHaveBeenCalledTimes(1))
    expect(save).toHaveBeenLastCalledWith({
      title: '群规范',
      content: '按验收标准逐项汇报。',
      tags: ['协作', '验收'],
      pinned: false
    })
    await waitFor(() =>
      expect(document.querySelector('[data-group-templates-notice]')).toBeTruthy()
    )
    fireEvent.click(document.querySelector('[data-group-template-edit="t1"]')!)
    fireEvent.change(document.querySelector('[data-group-template-title]')!, {
      target: { value: '本群交付 v2' }
    })
    fireEvent.click(document.querySelector('[data-group-template-save]')!)
    await waitFor(() => expect(save).toHaveBeenCalledTimes(2))
    expect(save).toHaveBeenLastCalledWith({
      templateId: 't1',
      expectedRevision: 3,
      title: '本群交付 v2',
      content: '只返回结果、证据和未完成项。',
      tags: ['交付'],
      pinned: true
    })
    expect(window.localStorage.getItem(PROMPT_SHELF_STORAGE_KEY)).toBeNull()
    expect(remove).not.toHaveBeenCalled()
  })
})
