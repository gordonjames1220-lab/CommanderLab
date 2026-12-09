import * as cmds from '../net/commands'
import type { ProfileAppearance, ProfileLeaderboardEntry, ServerProfileSnapshot } from '../net/commands'
import type { DeckJson } from '../net/types'
import type { DeckV2 } from '../decks/types'
import { getDeckStorage } from '../decks/storage'
import { matchHistoryStore, type MatchRecord } from './matchHistory'
import { deckSyncBridge, matchSyncBridge } from './syncBridge'
import { getGateway } from '../state/gateway'
import { loadConn, saveActiveDeck, saveConn } from '../state/persistence'
import { getState, setState } from '../state/state'

export const PROFILE_SYNCED_EVENT = 'commanderlab:profile-synced'

const LAST_SYNCED_USER_KEY = 'commanderlab_profile_last_user'
const DELETED_DECK_IDS_KEY = 'commanderlab_deleted_deck_ids'
const STATS_CLEARED_AT_KEY = 'commanderlab_stats_cleared_at'

let suppressDeckSync = false
let suppressMatchSync = false

export function isDeckSyncSuppressed(): boolean {
  return suppressDeckSync
}

export function isMatchSyncSuppressed(): boolean {
  return suppressMatchSync
}

async function withoutDeckSync<T>(fn: () => Promise<T>): Promise<T> {
  suppressDeckSync = true
  try {
    return await fn()
  } finally {
    suppressDeckSync = false
  }
}

async function withoutMatchSync<T>(fn: () => Promise<T>): Promise<T> {
  suppressMatchSync = true
  try {
    return await fn()
  } finally {
    suppressMatchSync = false
  }
}

function normalizeUser(username: string | undefined | null): string {
  return (username ?? '').trim().toLowerCase()
}

function isWsConnected(): boolean {
  try {
    return Boolean(getGateway()?.isOpen) && Boolean(getState().conn?.username?.trim())
  } catch {
    return false
  }
}

function safeLsGet(key: string): string | null {
  try {
    return typeof localStorage !== 'undefined' ? localStorage.getItem(key) : null
  } catch {
    return null
  }
}

function safeLsSet(key: string, value: string): void {
  try {
    if (typeof localStorage !== 'undefined') localStorage.setItem(key, value)
  } catch {}
}

function loadDeletedDeckIds(): Record<string, number> {
  const raw = safeLsGet(DELETED_DECK_IDS_KEY)
  if (!raw) return {}
  try {
    const parsed = JSON.parse(raw) as Record<string, unknown>
    const out: Record<string, number> = {}
    if (parsed && typeof parsed === 'object') {
      for (const [k, v] of Object.entries(parsed)) {
        if (typeof v === 'number' && Number.isFinite(v) && v > 0) out[k] = v
      }
    }
    return out
  } catch {
    return {}
  }
}

function saveDeletedDeckIds(map: Record<string, number>): void {
  safeLsSet(DELETED_DECK_IDS_KEY, JSON.stringify(map))
}

function loadStatsClearedAt(): number {
  const raw = safeLsGet(STATS_CLEARED_AT_KEY)
  const n = raw ? Number(raw) : 0
  return Number.isFinite(n) && n > 0 ? n : 0
}

function saveStatsClearedAt(ts: number): void {
  safeLsSet(STATS_CLEARED_AT_KEY, String(ts))
}

function isSameOrFirstSyncUser(normalizedUser: string): boolean {
  const prev = normalizeUser(safeLsGet(LAST_SYNCED_USER_KEY))
  return !prev || prev === normalizedUser
}

function hasServerDiffForDecks(local: DeckV2[], server: DeckV2[], serverDeleted: Record<string, number>): DeckV2[] {
  const serverById = new Map(server.map((d) => [d.id, d]))
  const toUpload: DeckV2[] = []
  for (const d of local) {
    const deletedAt = serverDeleted[d.id]
    if (deletedAt != null && deletedAt >= d.updatedAt) continue
    const remote = serverById.get(d.id)
    if (!remote || d.updatedAt > remote.updatedAt) {
      toUpload.push(d)
    }
  }
  return toUpload
}

function matchIdentity(m: MatchRecord): string {
  return m.gameId ? `game:${m.gameId.slice(0, 8)}` : `id:${m.id}`
}

function hasServerDiffForMatches(local: MatchRecord[], server: MatchRecord[], clearedAt: number): MatchRecord[] {
  const seen = new Set(server.map(matchIdentity))
  return local.filter((m) => m.endedAt > clearedAt && !seen.has(matchIdentity(m)))
}

async function applyCanonicalSnapshotToLocal(canonical: ServerProfileSnapshot, allowDeleteMissingDecks: boolean): Promise<void> {
  const storage = getDeckStorage()
  const serverDecks = canonical.decks ?? []
  const serverById = new Map(serverDecks.map((d) => [d.id, d]))
  const serverDeleted = canonical.deletedDeckIds ?? {}
  const localDecks = await storage.list()

  await withoutDeckSync(async () => {
    for (const local of localDecks) {
      const deletedAt = serverDeleted[local.id]
      if (deletedAt != null && deletedAt >= local.updatedAt) {
        await storage.del(local.id)
      } else if (allowDeleteMissingDecks && !serverById.has(local.id)) {
        await storage.del(local.id)
      }
    }
    const afterDeletes = await storage.list()
    const localById = new Map(afterDeletes.map((d) => [d.id, d]))
    for (const remote of serverDecks) {
      const existing = localById.get(remote.id)
      if (!existing || remote.updatedAt > existing.updatedAt) {
        await storage.put(remote, { preserveUpdatedAt: true })
      }
    }
  })

  if (allowDeleteMissingDecks) {
    const currentActive = getState().myDeck as (DeckJson & { id?: string }) | null
    if (currentActive) {
      const matched = serverDecks.find((d) => (currentActive.id ? d.id === currentActive.id : d.name === currentActive.name))
      if (matched) {
        saveActiveDeck(matched)
        setState({ myDeck: matched, sideboard: matched.sideboard ?? [] })
      } else {
        saveActiveDeck(null)
        setState({ myDeck: null, sideboard: [] })
      }
    }
  }

  const effectiveClearedAt = Math.max(loadStatsClearedAt(), canonical.statsClearedAt ?? 0)
  saveStatsClearedAt(effectiveClearedAt)

  await withoutMatchSync(async () => {
    const serverMatches = canonical.matches ?? []
    const localMatches = await matchHistoryStore.list()
    const shouldReplaceMatches =
      allowDeleteMissingDecks ||
      effectiveClearedAt > 0 ||
      localMatches.some((m) => m.endedAt <= effectiveClearedAt)

    if (shouldReplaceMatches) {
      await matchHistoryStore.clear()
      for (const m of serverMatches) {
        if (m.endedAt > effectiveClearedAt) {
          await matchHistoryStore.add({
            endedAt: m.endedAt,
            gameId: m.gameId,
            deckName: m.deckName,
            commander: m.commander ?? null,
            format: m.format,
            opponents: m.opponents,
            result: m.result,
            turns: m.turns,
            life: m.life,
          })
        }
      }
    } else {
      for (const m of serverMatches) {
        await matchHistoryStore.add({
          endedAt: m.endedAt,
          gameId: m.gameId,
          deckName: m.deckName,
          commander: m.commander ?? null,
          format: m.format,
          opponents: m.opponents,
          result: m.result,
          turns: m.turns,
          life: m.life,
        })
      }
    }
  })

  if (canonical.profile) {
    const currConn = getState().conn ?? loadConn()
    if (currConn && normalizeUser(currConn.username) === normalizeUser(canonical.username)) {
      const nextFlag = canonical.profile.flagName || currConn.flagName
      const nextAvatar = canonical.profile.avatarId ?? currConn.avatarId
      if (nextFlag !== currConn.flagName || nextAvatar !== currConn.avatarId) {
        const updated = { ...currConn, flagName: nextFlag, avatarId: nextAvatar }
        setState({ conn: updated })
        saveConn(updated)
      }
    }
  }
}

export async function syncProfileOnConnect(opts: {
  username: string
  flagName?: string
  avatarId?: number
}): Promise<ServerProfileSnapshot | null> {
  const normUser = normalizeUser(opts.username)
  if (!normUser) return null

  const server = await cmds.profileGet().catch(() => null)
  if (!server) return null

  const sameOrFirst = isSameOrFirstSyncUser(normUser)
  const serverDecks = server.decks ?? []
  const serverDeleted = server.deletedDeckIds ?? {}
  const serverMatches = server.matches ?? []
  const serverClearedAt = server.statsClearedAt ?? 0

  let canonical = server
  if (sameOrFirst) {
    const localDecks = await getDeckStorage().list()
    const localDeleted = loadDeletedDeckIds()
    const localMatches = await matchHistoryStore.list()
    const localClearedAt = loadStatsClearedAt()
    const effectiveClearedAt = Math.max(serverClearedAt, localClearedAt)

    const decksToUpload = hasServerDiffForDecks(localDecks, serverDecks, serverDeleted)
    const matchesToUpload = hasServerDiffForMatches(localMatches, serverMatches, effectiveClearedAt)

    const patchDeleted: Record<string, number> = {}
    for (const [id, ts] of Object.entries(localDeleted)) {
      if ((serverDeleted[id] ?? 0) < ts) patchDeleted[id] = ts
    }

    const profilePatch: ProfileAppearance = {}
    // Preserve server appearance on a fresh device unless none was stored on the server yet.
    if (!server.profile?.flagName && opts.flagName) profilePatch.flagName = opts.flagName
    if (server.profile?.avatarId == null && opts.avatarId != null) profilePatch.avatarId = opts.avatarId

    const hasPatch =
      decksToUpload.length > 0 ||
      matchesToUpload.length > 0 ||
      Object.keys(patchDeleted).length > 0 ||
      localClearedAt > serverClearedAt ||
      Object.keys(profilePatch).length > 0

    if (hasPatch) {
      const synced = await cmds
        .profileSync({
          ...(Object.keys(profilePatch).length > 0 ? { profile: profilePatch } : null),
          ...(decksToUpload.length > 0 ? { decks: decksToUpload } : null),
          ...(Object.keys(patchDeleted).length > 0 ? { deletedDeckIds: patchDeleted } : null),
          ...(matchesToUpload.length > 0 ? { matches: matchesToUpload } : null),
          ...(localClearedAt > serverClearedAt ? { statsClearedAt: localClearedAt } : null),
        })
        .catch(() => null)
      if (synced) canonical = synced
    }
  } else if (!server.profile?.flagName && !server.profile?.avatarId && (opts.flagName || opts.avatarId != null)) {
    const synced = await cmds
      .profileSync({
        profile: {
          ...(opts.flagName ? { flagName: opts.flagName } : null),
          ...(opts.avatarId != null ? { avatarId: opts.avatarId } : null),
        },
      })
      .catch(() => null)
    if (synced) canonical = synced
  }

  await applyCanonicalSnapshotToLocal(canonical, !sameOrFirst)
  safeLsSet(LAST_SYNCED_USER_KEY, normUser)
  saveDeletedDeckIds({})

  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent(PROFILE_SYNCED_EVENT, { detail: canonical }))
  }
  return canonical
}

export function notifyDeckSaved(deck: DeckV2): void {
  if (suppressDeckSync) return
  const deleted = loadDeletedDeckIds()
  if (deleted[deck.id] != null) {
    delete deleted[deck.id]
    saveDeletedDeckIds(deleted)
  }
  if (!isWsConnected()) return
  void cmds.profilePutDeck(deck).catch(() => {})
}

export function notifyDeckDeleted(deckId: string): void {
  if (suppressDeckSync || !deckId) return
  const deletedAt = Date.now()
  const deleted = loadDeletedDeckIds()
  deleted[deckId] = deletedAt
  saveDeletedDeckIds(deleted)
  if (!isWsConnected()) return
  void cmds.profileDeleteDeck(deckId, deletedAt).catch(() => {})
}

export function notifyMatchAdded(match: MatchRecord): void {
  if (suppressMatchSync) return
  if (!isWsConnected()) return
  void cmds.profileAddMatch(match).catch(() => {})
}

export function notifyMatchesCleared(clearedAt = Date.now()): void {
  if (suppressMatchSync) return
  saveStatsClearedAt(clearedAt)
  if (!isWsConnected()) return
  void cmds.profileClearMatches(clearedAt).catch(() => {})
}

export function notifyProfileAppearanceSaved(profile: ProfileAppearance): void {
  if (!isWsConnected()) return
  void cmds.profileSync({ profile }).catch(() => {})
}

export function normalizeProxyHttpBase(wsHost: string): string | null {
  const trimmed = wsHost.trim().replace(/\/+$/, '')
  if (!trimmed) return null
  if (/^https?:\/\//i.test(trimmed)) {
    try {
      const u = new URL(trimmed)
      return `${u.protocol}//${u.hostname}:8788`
    } catch {
      return null
    }
  }
  if (/^wss?:\/\//i.test(trimmed)) {
    try {
      const u = new URL(trimmed)
      const proto = u.protocol === 'wss:' ? 'https:' : 'http:'
      return `${proto}//${u.hostname}:8788`
    } catch {
      return null
    }
  }
  const bare = trimmed.replace(/:\d+$/, '')
  return `http://${bare}:8788`
}

export async function fetchHttpProfileLeaderboard(wsHost: string, timeoutMs = 1800): Promise<ProfileLeaderboardEntry[]> {
  const base = normalizeProxyHttpBase(wsHost)
  if (!base || typeof fetch === 'undefined') return []
  const ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null
  const timer = ctrl ? setTimeout(() => ctrl.abort(), timeoutMs) : null
  try {
    const res = await fetch(`${base}/api/profiles`, { signal: ctrl?.signal })
    if (!res.ok) return []
    const json = (await res.json()) as { profiles?: ProfileLeaderboardEntry[] }
    return Array.isArray(json.profiles) ? json.profiles : []
  } catch {
    return []
  } finally {
    if (timer) clearTimeout(timer)
  }
}

export function syncActiveDeckOnPut(deck: DeckV2): void {
  const current = getState().myDeck as (DeckJson & { id?: string }) | null
  if (!current) return
  const matches = current.id ? current.id === deck.id : current.name === deck.name
  if (!matches) return
  saveActiveDeck(deck)
  setState({ myDeck: deck, sideboard: deck.sideboard ?? [] })
}

export function syncActiveDeckOnDelete(deckId: string): void {
  const current = getState().myDeck as (DeckJson & { id?: string }) | null
  if (!current) return
  const matches = current.id ? current.id === deckId : current.name === deckId
  if (!matches) return
  saveActiveDeck(null)
  setState({ myDeck: null, sideboard: [] })
}

export function initProfileSyncHooks(): void {
  deckSyncBridge.onPut = notifyDeckSaved
  deckSyncBridge.onDel = notifyDeckDeleted
  deckSyncBridge.onStoragePut = syncActiveDeckOnPut
  deckSyncBridge.onStorageDel = syncActiveDeckOnDelete
  matchSyncBridge.onAdd = notifyMatchAdded
  matchSyncBridge.onClear = notifyMatchesCleared
}

initProfileSyncHooks()
