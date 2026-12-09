import { act, renderHook, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { useDeckChoices } from './useDeckChoices'
import { getDeckStorage } from '../../decks/storage'
import { PROFILE_SYNCED_EVENT } from '../../system/profileSync'
import type { DeckV2 } from '../../decks/types'

function deckWith(id: string, cardNames: string[], updatedAt = 1000): DeckV2 {
  return {
    id,
    name: `Deck ${id}`,
    format: 'Commander',
    colors: [],
    cards: cardNames.map((cardName, i) => ({
      cardName,
      setCode: 'M10',
      cardNumber: String(i + 1),
      amount: 1,
    })),
    sideboard: [],
    createdAt: 500,
    updatedAt,
    source: 'custom',
  }
}

describe('useDeckChoices', () => {
  afterEach(async () => {
    const storage = getDeckStorage()
    const all = await storage.list()
    await Promise.all(all.map((d) => storage.del(d.id)))
    vi.restoreAllMocks()
  })

  it('replaces a stale storeDeck snapshot with the latest edited deck from storage and refreshes on profile sync', async () => {
    const storage = getDeckStorage()
    const edited = deckWith('d-sync', ['Sol Ring', 'Forest'], 2000)
    await storage.put(edited)

    const staleStoreDeck = deckWith('d-sync', ['Sol Ring', 'Removed Card', 'Forest'], 1000)
    const setSeatConfigs = vi.fn()

    const { result } = renderHook(() => useDeckChoices(staleStoreDeck, setSeatConfigs))

    await waitFor(() => {
      expect(result.current.decksLoaded).toBe(true)
      expect(result.current.myDeck?.cards.map((c) => c.cardName)).toEqual(['Sol Ring', 'Forest'])
    })

    // Simulate a profile sync arriving with an even newer edit while the dialog is open
    const syncedLater = deckWith('d-sync', ['Forest'], 3000)
    await storage.put(syncedLater)
    await act(async () => {
      window.dispatchEvent(new CustomEvent(PROFILE_SYNCED_EVENT))
    })

    await waitFor(() => {
      expect(result.current.myDeck?.cards.map((c) => c.cardName)).toEqual(['Forest'])
    })
  })
})
