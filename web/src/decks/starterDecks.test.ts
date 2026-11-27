import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { DeckV2 } from './types'
import { addStarterDecks, starterDeckItems, STARTER_DECK_IDS } from './starterDecks'

const stored = vi.hoisted(() => ({ decks: [] as DeckV2[] }))

vi.mock('./storage', () => ({
  getDeckStorage: () => ({ put: async (d: DeckV2) => { stored.decks.push(d) } }),
}))

describe('starter decks', () => {
  beforeEach(() => { stored.decks = [] })

  it('built-in starter decks are stripped from CommanderLab', async () => {
    expect([...STARTER_DECK_IDS]).toEqual([])
    expect(starterDeckItems()).toEqual([])
    expect(await addStarterDecks()).toEqual([])
    expect(stored.decks).toEqual([])
  })
})
