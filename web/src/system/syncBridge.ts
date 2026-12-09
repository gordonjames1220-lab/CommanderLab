import type { DeckV2 } from '../decks/types'
import type { MatchRecord } from './matchHistory'

export const deckSyncBridge: {
  onPut?: (deck: DeckV2) => void
  onDel?: (id: string) => void
  onStoragePut?: (deck: DeckV2) => void
  onStorageDel?: (id: string) => void
} = {}

export const matchSyncBridge: {
  onAdd?: (record: MatchRecord) => void
  onClear?: (clearedAt: number) => void
} = {}
