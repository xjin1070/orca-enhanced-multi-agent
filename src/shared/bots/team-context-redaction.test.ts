import { describe, expect, it } from 'vitest'
import { redactTeamPaths, TEAM_LOCAL_PATH_PLACEHOLDER } from './team-context-redaction'

const LOCAL = TEAM_LOCAL_PATH_PLACEHOLDER

function deepFreeze(value: unknown): void {
  if (value !== null && typeof value === 'object') {
    for (const child of Object.values(value)) deepFreeze(child)
    Object.freeze(value)
  }
}

describe('redactTeamPaths', () => {
  it('masks Windows drive and POSIX absolute paths with a uniform placeholder', () => {
    const input =
      'Copied C:\\Users\\Alice\\private\\a.txt and D:\\work\\repo\\b.ts; see /Users/ada/notes/c.md, /home/grace/d and /tmp/build/e.log.'
    expect(redactTeamPaths(input)).toBe(
      `Copied ${LOCAL} and ${LOCAL}; see ${LOCAL}, ${LOCAL} and ${LOCAL}.`
    )
    expect(redactTeamPaths('d:/work/repo/file.ts and C:\\Users\\ada\\x.txt')).toBe(
      `${LOCAL} and ${LOCAL}`
    )
  })

  it('keeps remote URLs whole and still redacts local paths beside or inside their titles', () => {
    const remote =
      'https://docs.example.com/Users/ada/report.html and http://127.0.0.1:9000/D:/work/a.ts?p=/home/grace#/root/x'
    expect(redactTeamPaths(`Read ${remote}; local /Users/ada/secret.txt.`)).toBe(
      `Read ${remote}; local ${LOCAL}.`
    )
    expect(
      redactTeamPaths(
        '[report](https://example.com/Users/ada/report.pdf) backed by /Users/ada/report.pdf'
      )
    ).toBe(`[report](https://example.com/Users/ada/report.pdf) backed by ${LOCAL}`)
    expect(
      redactTeamPaths(
        '[report](https://example.com/r "Saved at /Users/ada/private/report.pdf") and /tmp/next.log'
      )
    ).toBe(`[report](https://example.com/r "Saved at ${LOCAL}") and ${LOCAL}`)
  })

  it('masks local file URLs, UNC/WSL, Git Bash, tilde and environment shortcuts', () => {
    const cases: [string, string][] = [
      ['file:///C:/Users/ada/AppData/Local/secret.txt', LOCAL],
      ['FILE:///Users/ada/My%20Documents/report.pdf', LOCAL],
      ['file:/home/ada/report.pdf', LOCAL],
      [String.raw`\\wsl$\Ubuntu\home\ada\secret.txt`, LOCAL],
      [String.raw`\\server\share\My Docs\report.txt`, LOCAL],
      [String.raw`\\?\C:\Users\ada\private.log`, LOCAL],
      ['~/notes/plan.md', LOCAL],
      ['$HOME/notes/plan.md', LOCAL],
      ['%USERPROFILE%\\Desktop\\secret.txt', LOCAL],
      ['/cygdrive/c/Users/ada/private.txt', LOCAL],
      ['/c/Users/ada/private.txt', LOCAL]
    ]
    for (const [input, expected] of cases) {
      expect(redactTeamPaths(input), input).toBe(expected)
    }
  })

  it('handles spaces in raw, quoted, angle-wrapped, Markdown and escaped JSON paths', () => {
    expect(redactTeamPaths(String.raw`C:\Users\Alice\My Documents\quarterly report.pdf`)).toBe(
      LOCAL
    )
    expect(
      redactTeamPaths(String.raw`C:\Users\Alice\My Documents\annual financial report.pdf`)
    ).toBe(LOCAL)
    expect(redactTeamPaths(String.raw`Saved C:\Users\Alice\file.txt was copied.`)).toBe(
      `Saved ${LOCAL} was copied.`
    )
    expect(redactTeamPaths(String.raw`"C:\Users\Alice\My Documents\quarterly report.pdf"`)).toBe(
      `"${LOCAL}"`
    )
    expect(redactTeamPaths(String.raw`'D:\Users\ada\My Work\final report.docx'`)).toBe(`'${LOCAL}'`)
    expect(redactTeamPaths('`/Users/ada/My Documents/quarterly report.pdf`')).toBe(
      '`' + LOCAL + '`'
    )
    expect(redactTeamPaths(String.raw`[report](<C:\Users\Alice\My Documents\report.pdf>)`)).toBe(
      `[report](<${LOCAL}>)`
    )
    expect(redactTeamPaths(String.raw`[report](D:\work\out\report.pdf)`)).toBe(`[report](${LOCAL})`)
    const rendered = String.raw`{"seq":9,"eventId":"evt-9","kind":"file.declared","payload":{"path":"C:\\Users\\Alice\\My Documents\\report.pdf","name":"report.pdf"}}`
    const redacted = redactTeamPaths(rendered)
    expect(redacted).toBe(
      `{"seq":9,"eventId":"evt-9","kind":"file.declared","payload":{"path":"${LOCAL}","name":"report.pdf"}}`
    )
    expect(JSON.parse(redacted)).toEqual({
      seq: 9,
      eventId: 'evt-9',
      kind: 'file.declared',
      payload: { path: LOCAL, name: 'report.pdf' }
    })
    const serializedEvent = JSON.stringify({
      seq: 10,
      eventId: 'evt-10',
      kind: 'message.posted',
      payload: {
        text: String.raw`C:\Users\Alice\My Documents\quarterly report.pdf`,
        images: [String.raw`\\wsl$\Ubuntu\home\ada\chart.png`]
      }
    })
    const redactedSerializedEvent = redactTeamPaths(serializedEvent)
    expect(JSON.parse(redactedSerializedEvent)).toEqual({
      seq: 10,
      eventId: 'evt-10',
      kind: 'message.posted',
      payload: { text: LOCAL, images: [LOCAL] }
    })
    expect(redactedSerializedEvent).not.toMatch(/Alice|ada|\\\\wsl|C:/)
  })

  it('recursively returns detached JSON containers while preserving metadata, keys and scalar types', () => {
    const original = {
      seq: 41,
      eventId: 'evt-41',
      kind: 'file.declared',
      operationId: 'op-41',
      payloadVersion: 1,
      createdAt: 1_700_000_000_000,
      payload: {
        path: String.raw`D:\work\orca\secret.txt`,
        name: 'secret.txt',
        bytes: 2048,
        ok: true,
        missing: null,
        score: 1.5,
        tags: ['local', String.raw`/Users/ada/private/tag.txt`],
        nested: [[String.raw`C:\Users\Alice\private\nested.txt`], { empty: {} }],
        empty: {},
        list: []
      }
    }
    deepFreeze(original)
    const before = JSON.stringify(original)
    const result = redactTeamPaths(original)
    const expectedPayload = {
      path: LOCAL,
      name: 'secret.txt',
      bytes: 2048,
      ok: true,
      missing: null,
      score: 1.5,
      tags: ['local', LOCAL],
      nested: [[LOCAL], { empty: {} }],
      empty: {},
      list: []
    }
    expect(result).toEqual({
      seq: 41,
      eventId: 'evt-41',
      kind: 'file.declared',
      operationId: 'op-41',
      payloadVersion: 1,
      createdAt: 1_700_000_000_000,
      payload: expectedPayload
    })
    expect(result).not.toBe(original)
    expect(result.payload).not.toBe(original.payload)
    expect(result.payload.tags).not.toBe(original.payload.tags)
    expect(result.payload.nested).not.toBe(original.payload.nested)
    expect(result.payload.empty).not.toBe(original.payload.empty)
    expect(Object.keys(result)).toEqual(Object.keys(original))
    expect(Object.keys(result.payload)).toEqual(Object.keys(original.payload))
    expect(JSON.stringify(original)).toBe(before)
    expect(result.payload.path).toBe(LOCAL)
    result.payload.tags[0] = 'changed'
    ;(result.payload.nested[0] as string[])[0] = 'changed'
    expect(original.payload.tags[0]).toBe('local')
    expect((original.payload.nested[0] as string[])[0]).toBe(String.raw`C:\Users\Alice\private\nested.txt`)
  })

  it('preserves punctuation, Markdown wrappers, relative paths, routes and XML tags', () => {
    expect(redactTeamPaths('路径：C:\\Users\\Alice\\private\\a.txt。然后 /Users/ada/b.txt)')).toBe(
      `路径：${LOCAL}。然后 ${LOCAL})`
    )
    expect(redactTeamPaths('(see /tmp/a.log).')).toBe(`(see ${LOCAL}).`)
    expect(
      redactTeamPaths(
        '<team_context coverage="seq 1..1">src/shared/bots/file.ts ./Users/ada/a.md docs/Users/ada.md /api/v1/users</team_context>'
      )
    ).toBe(
      '<team_context coverage="seq 1..1">src/shared/bots/file.ts ./Users/ada/a.md docs/Users/ada.md /api/v1/users</team_context>'
    )
    expect(redactTeamPaths('owner said hello')).toBe('owner said hello')
  })

  it('is deterministic, idempotent and leaves no raw absolute-path root in serialized output', () => {
    const value = {
      seq: 7,
      eventId: 'evt-7',
      kind: 'message.posted',
      payload: {
        text: 'A C:\\Users\\Alice\\a.txt B /Users/ada/b.txt C D:\\work\\c.txt',
        images: ['/Users/ada/e.png', String.raw`\\wsl$\Ubuntu\home\ada\f.png`]
      }
    }
    const first = redactTeamPaths(value)
    const second = redactTeamPaths(value)
    expect(second).toEqual(first)
    expect(redactTeamPaths(first)).toEqual(first)
    expect(first).toEqual({
      seq: 7,
      eventId: 'evt-7',
      kind: 'message.posted',
      payload: {
        text: `A ${LOCAL} B ${LOCAL} C ${LOCAL}`,
        images: [LOCAL, LOCAL]
      }
    })
    const serialized = JSON.stringify(first)
    for (const fragment of ['Alice', 'ada', 'D:', '/Users/', '/home/']) {
      expect(serialized).not.toContain(fragment)
    }
    expect(redactTeamPaths(LOCAL)).toBe(LOCAL)
  })
})
