import { describe, expect, it } from 'vitest'
import { COMMAND_SPECS } from '../specs'
import { HANDLER_COMMAND_KEYS } from './dispatch'
import { HANDLER_GROUPS } from './handler-group-manifest'

describe('CLI handler group manifest', () => {
  it('routes every command spec to a group that exports exactly its declared keys', async () => {
    const unrouted = COMMAND_SPECS.map((spec) => spec.path.join(' ')).filter(
      (key) => !HANDLER_COMMAND_KEYS.has(key)
    )
    expect(unrouted).toEqual([])
    for (const group of HANDLER_GROUPS) {
      const exported = Object.keys(await group.load())
      expect(exported.toSorted(), group.name).toEqual(group.keys.toSorted())
    }
  })

  it('declares CLI command specs for every group collaboration Bot command', () => {
    const declared = new Set(COMMAND_SPECS.map((spec) => spec.path.join(' ')))
    for (const key of [
      'bot tasks',
      'bot task create',
      'bot task claim',
      'bot task update',
      'bot task follow-up',
      'bot announcement ack',
      'bot cards',
      'bot templates'
    ]) {
      expect(declared.has(key), key).toBe(true)
    }
  })
})
