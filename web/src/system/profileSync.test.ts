// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { getDeckStorage } from '../decks/storage'
import type { DeckV2 } from '../decks/types'
import { matchHistoryStore } from './matchHistory'
import {
  PROFILE_SYNCED_EVENT,
  initProfileSyncHooks,
  normalizeProxyHttpBase,
  syncProfileOnConnect,
} from './profileSync'
import * as cmds from '../net/commands'
import { getState, setState } from '../state/state'

vi.mock('../state/gateway', () => ({
  getGateway: () => ({ isOpen: true }),
}))

function sampleDeck(id: string, name: string, updatedAt: number): DeckV2 {
  return {
    id,
    name,
    format: 'Commander',
    colors: ['G'],
    cards: [{ cardName: 'Forest', setCode: 'LEA', cardNumber: '294', amount: 100 }],
    sideboard: [],
    favorite: false,
    createdAt: updatedAt,
    updatedAt,
    source: 'custom',
  }
}

describe('profileSync', () => {
  const mockStorage: Record<string, string> = {}

  beforeEach(async () => {
    for (const k of Object.keys(mockStorage)) delete mockStorage[k]
    vi.stubGlobal('localStorage', {
      getItem: (key: string) => mockStorage[key] ?? null,
      setItem: (key: string, value: string) => {
        mockStorage[key] = value
      },
      removeItem: (key: string) => {
        delete mockStorage[key]
      },
      clear: () => {
        for (const k of Object.keys(mockStorage)) delete mockStorage[k]
      },
    })
    setState({ conn: null })
    localStorage.clear()
    initProfileSyncHooks()
    const storage = getDeckStorage()
    for (const d of await storage.list()) await storage.del(d.id)
    await matchHistoryStore.clear()
    localStorage.clear()
    setState({ conn: { wsHost: '100.88.183.66', proxyPort: 8787, serverHost: '100.88.183.66', port: 17171, username: 'Alice', password: '' } })
  })

  afterEach(() => {
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
  })

  it('auto-merges local IndexedDB decks and match records with server profile on first login', async () => {
    const storage = getDeckStorage()
    await storage.put(sampleDeck('local-1', 'Local Azusa', 200))
    const remoteUpdated = Date.now() + 10_000
    await matchHistoryStore.add({
      endedAt: 1000,
      gameId: 'local-g1',
      deckName: 'Local Azusa',
      format: 'Commander',
      opponents: ['Bob'],
      result: 'win',
      turns: 8,
      life: 32,
    })

    const getSpy = vi.spyOn(cmds, 'profileGet').mockResolvedValue({
      username: 'alice',
      displayName: 'Alice',
      profile: { flagName: 'us', avatarId: 12 },
      decks: [sampleDeck('remote-1', 'Remote Atraxa', remoteUpdated)],
      deletedDeckIds: {},
      matches: [
        {
          id: '2000_remoteg2',
          endedAt: 2000,
          gameId: 'remoteg2',
          deckName: 'Remote Atraxa',
          format: 'Commander',
          opponents: ['Carol'],
          result: 'loss',
          turns: 10,
          life: 0,
        },
      ],
      statsClearedAt: 0,
    })

    const mergedSnapshot = {
      username: 'alice',
      displayName: 'Alice',
      profile: { flagName: 'us', avatarId: 12 },
      decks: [sampleDeck('remote-1', 'Remote Atraxa', remoteUpdated), sampleDeck('local-1', 'Local Azusa', 200)],
      deletedDeckIds: {},
      matches: [
        {
          id: '2000_remoteg2',
          endedAt: 2000,
          gameId: 'remoteg2',
          deckName: 'Remote Atraxa',
          format: 'Commander',
          opponents: ['Carol'],
          result: 'loss' as const,
          turns: 10,
          life: 0,
        },
        {
          id: '1000_local-g1',
          endedAt: 1000,
          gameId: 'local-g1',
          deckName: 'Local Azusa',
          format: 'Commander',
          opponents: ['Bob'],
          result: 'win' as const,
          turns: 8,
          life: 32,
        },
      ],
      statsClearedAt: 0,
    }
    const syncSpy = vi.spyOn(cmds, 'profileSync').mockResolvedValue(mergedSnapshot)
    const putDeckSpy = vi.spyOn(cmds, 'profilePutDeck').mockResolvedValue(true)

    const events: unknown[] = []
    window.addEventListener(PROFILE_SYNCED_EVENT, (e) => events.push((e as CustomEvent).detail))

    const res = await syncProfileOnConnect({ username: 'Alice', flagName: 'es', avatarId: 10 })
    expect(getSpy).toHaveBeenCalledOnce()
    expect(syncSpy).toHaveBeenCalledOnce()
    expect(syncSpy.mock.calls[0][0].decks?.map((d) => d.id)).toEqual(['local-1'])
    expect(syncSpy.mock.calls[0][0].matches?.map((m) => m.gameId)).toEqual(['local-g1'])
    // Writing remote decks locally during reconciliation must NOT echo back to profilePutDeck
    expect(putDeckSpy).not.toHaveBeenCalled()
    expect(res?.decks?.map((d) => d.id)).toEqual(['remote-1', 'local-1'])
    expect((await storage.list()).map((d) => d.id)).toEqual(['remote-1', 'local-1'])
    expect((await matchHistoryStore.list()).length).toBe(2)
    expect(events).toHaveLength(1)
  })

  it('isolates profiles when switching to another username on the same device', async () => {
    localStorage.setItem('commanderlab_profile_last_user', 'alice')
    const storage = getDeckStorage()
    await storage.put(sampleDeck('alice-deck', 'Alice Private Deck', 500))

    vi.spyOn(cmds, 'profileGet').mockResolvedValue({
      username: 'bob',
      displayName: 'Bob',
      profile: { flagName: 'ca', avatarId: 5 },
      decks: [sampleDeck('bob-deck', 'Bob Krenko', 400)],
      deletedDeckIds: {},
      matches: [],
      statsClearedAt: 0,
    })
    const syncSpy = vi.spyOn(cmds, 'profileSync').mockResolvedValue(null)

    await syncProfileOnConnect({ username: 'Bob' })
    expect(syncSpy).not.toHaveBeenCalled()
    expect((await storage.list()).map((d) => d.id)).toEqual(['bob-deck'])
  })

  it('normalizes proxy HTTP base URLs to port 8788', () => {
    expect(normalizeProxyHttpBase('100.88.183.66')).toBe('http://100.88.183.66:8788')
    expect(normalizeProxyHttpBase('http://100.88.183.66:8787')).toBe('http://100.88.183.66:8788')
    expect(normalizeProxyHttpBase('wss://proxy.example.com/ws')).toBe('https://proxy.example.com:8788')
  })

  it('syncs store.myDeck when an edited deck is saved or deleted in storage, and preserves remote updatedAt', async () => {
    const storage = getDeckStorage()
    const initial = sampleDeck('d-edit', 'Edited Deck', 1000)
    await storage.put(initial)
    setState({ myDeck: initial as never })

    // Editing the deck (e.g. removing Lightning Bolt) immediately updates store.myDeck
    const edited = { ...initial, cards: [], updatedAt: 2000 }
    await storage.put(edited)
    expect(getState().myDeck?.cards).toEqual([])

    // Deleting the deck clears store.myDeck
    await storage.del('d-edit')
    expect(getState().myDeck).toBeNull()

    // Downloading a remote deck from profileGet preserves its remote updatedAt (does not inflate to Date.now())
    const remoteDeck = sampleDeck('d-remote', 'Remote Deck', 12345)
    vi.spyOn(cmds, 'profileGet').mockResolvedValue({
      username: 'alice',
      displayName: 'Alice',
      profile: { flagName: 'us', avatarId: 1 },
      decks: [remoteDeck],
      deletedDeckIds: {},
      matches: [],
      statsClearedAt: 0,
    })
    vi.spyOn(cmds, 'profileSync').mockResolvedValue(null)
    await syncProfileOnConnect({ username: 'Alice' })
    const savedRemote = await storage.get('d-remote')
    expect(savedRemote?.updatedAt).toBe(12345)
  })
})
