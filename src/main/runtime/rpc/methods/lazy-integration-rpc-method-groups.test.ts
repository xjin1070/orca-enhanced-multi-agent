import { describe, expect, it } from 'vitest'
import { BOT_RPC_METHODS } from './bot-rpc-methods'
import { LAZY_INTEGRATION_RPC_METHOD_GROUPS } from './lazy-integration-rpc-method-groups'

describe('lazy integration RPC method groups', () => {
  it('keeps bots.cards.save and every inventory method out of the generic bots group', () => {
    const inventory = LAZY_INTEGRATION_RPC_METHOD_GROUPS[0]!
    const genericBots = LAZY_INTEGRATION_RPC_METHOD_GROUPS[1]!
    expect(inventory.matches('bots.cards.save')).toBe(true)
    expect(genericBots.matches('bots.roster')).toBe(true)
    const genericNames = BOT_RPC_METHODS.filter((method) => !inventory.matches(method.name)).map(
      (method) => method.name
    )
    expect(genericNames).not.toContain('bots.cards.save')
    expect(genericNames.some((name) => name.startsWith('bots.groups.'))).toBe(false)
    expect(genericNames.some((name) => name.startsWith('bots.access.'))).toBe(false)
    expect(genericNames).toContain('bots.roster')
    expect(genericNames).toContain('bots.items.owner.list')
  })
})
