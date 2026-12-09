import { useCallback, useEffect, useState, type Dispatch, type SetStateAction } from 'react'
import { getAllAvailableDecks, deckRef, sameDeck, type Deck } from '../decks'
import { isHumanSeatType, type SeatConfig } from './constants'
import { PROFILE_SYNCED_EVENT } from '../../system/profileSync'

/**
 * The decks the Create Table wizard can seat: the list (bundled + legacy right away, the stored
 * decks once the async storage answers), my deck and the default deck for bot seats.
 */
export function useDeckChoices(storeDeck: Deck | null, setSeatConfigs: Dispatch<SetStateAction<SeatConfig[]>>) {
  const [availableDecks, setAvailableDecks] = useState<Deck[]>(() => getAllAvailableDecks())
  const [decksLoaded, setDecksLoaded] = useState(false)
  const loadDecks = useCallback(async (isCancelled?: () => boolean) => {
    try {
      const mod = await import('../../decks/storage')
      const st = mod.getDeckStorage()
      const v2 = await st.list()
      if (isCancelled?.()) return
      const maps = new Map<string, Deck>()
      for (const d of v2) {
        const deck: Deck = { ...d, id: d.id || `v2:${d.name}` }
        maps.set(deckRef(deck), deck)
      }
      for (const d of getAllAvailableDecks()) {
        if (!maps.has(deckRef(d))) maps.set(deckRef(d), d)
      }
      setAvailableDecks([...maps.values()])
    } catch {}
    if (!isCancelled?.()) setDecksLoaded(true)
  }, [])

  useEffect(() => {
    let cancelled = false
    void loadDecks(() => cancelled)
    const onSynced = () => { void loadDecks(() => cancelled) }
    window.addEventListener(PROFILE_SYNCED_EVENT, onSynced)
    return () => {
      cancelled = true
      window.removeEventListener(PROFILE_SYNCED_EVENT, onSynced)
    }
  }, [loadDecks])

  const [myDeck, setMyDeckState] = useState<Deck | null>(() => {
    const avail = getAllAvailableDecks()
    if (storeDeck) {
      const match = avail.find((d) => sameDeck(d, storeDeck))
      if (match) return match
      return storeDeck
    }
    return avail[0] ?? null
  })
  const [simDeck, setSimDeck] = useState<Deck | null>(() => getAllAvailableDecks()[0] ?? null)

  // Refresh selected decks whenever async storage / profile sync resolves so stale
  // storeDeck / localStorage snapshots are replaced by the latest stored deck edits.
  useEffect(() => {
    if (availableDecks.length === 0) return
    setMyDeckState((prev) => {
      if (!prev) return availableDecks[0]
      const fresh = availableDecks.find((d) => sameDeck(d, prev))
      return fresh ?? prev
    })
    setSimDeck((prev) => {
      if (!prev) return availableDecks[0]
      const fresh = availableDecks.find((d) => sameDeck(d, prev))
      return fresh ?? availableDecks[0]
    })
  }, [availableDecks])

  /** Resuelve un mazo por referencia estable (id) con fallback por nombre (form persistido antiguo). */
  const findDeck = (ref?: string): Deck | undefined => {
    if (!ref) return undefined
    return availableDecks.find((d) => deckRef(d) === ref) ?? availableDecks.find((d) => d.name === ref)
  }
  const selectMyDeck = (ref: string) => {
    setMyDeckState(findDeck(ref) ?? null)
  }
  const selectGlobalSimDeck = (ref: string) => {
    const d = findDeck(ref) ?? null
    setSimDeck(d)
    if (d) setSeatConfigs((prev) => prev.map((s) => !isHumanSeatType(s.type) ? { ...s, deckName: deckRef(d) } : s))
  }

  return { availableDecks, decksLoaded, myDeck, simDeck, findDeck, selectMyDeck, selectGlobalSimDeck }
}
