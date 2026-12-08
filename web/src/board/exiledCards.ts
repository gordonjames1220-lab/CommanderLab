import type { CardView, GameView, PermanentView } from '../net/types'
import { cardName, isAbilityCard } from '../cards/cardImages'

const SHARED_EXILE_ZONE_NAMES = new Set(['permanent - exile', 'exile'])
const PLAYER_EXILE_ZONE_RE = /^(?:suspended cards of|plots of|on an adventure from|foretold cards of)\b/i
const HEX_TAG_ALL_RE = /\[([0-9a-f]{3,8})\]/gi
const HEX_TAG_GLOBAL_RE = /\s*\[[0-9a-f]{3,8}\]/gi
const RULE_SPLIT_RE = /<br\s*\/?>|<hintstart\s*\/?>|\r?\n/i
const RULE_EXILE_RE = /^(?:imprinted(?:\s+cards?)?|imprinting|exiled(?:\s+cards?)?(?:\s+(?:with|by|under)\s+[^:—–-]+)?)\s*(?::|\s+[-—–]\s+)\s*(.+)$/i
const EMPTY_VALUE_RE = /^(?:none|nothing|empty|null|-|—)$/i
const PROSE_VALUE_RE = /^(?:when|whenever|if|as|you\s+may|that\s+card)\b/i

export interface AssociatedExiledCardsOptions {
  cardId?: string
  game?: GameView | null
  faceDownLabel?: string
}

function cleanText(raw: string): string {
  return raw
    .replace(/<[^>]*>/g, '')
    .replace(/&apos;|&#39;/gi, "'")
    .replace(/&quot;/gi, '"')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&nbsp;/gi, ' ')
    .replace(/\bICON_(?:GOOD|BAD|REQUIRE|RESTRICT)\s*/g, '')
    .replace(/\s+/g, ' ')
    .trim()
}

function unwrapOuterBrackets(line: string): string {
  const trimmed = line.trim()
  if (trimmed.startsWith('[') && trimmed.endsWith(']')) {
    return trimmed.slice(1, -1).trim()
  }
  return trimmed
}

function cleanCardLabel(raw: string): string {
  return cleanText(raw).replace(HEX_TAG_GLOBAL_RE, '').trim()
}

function normalizeZoneBaseName(raw: string): string {
  return cleanText(raw)
    .replace(HEX_TAG_GLOBAL_RE, '')
    .replace(/^(?:exiled?\s+(?:cards?\s+)?(?:with|by|for|of|from)\s+|imprinted\s+(?:on|with|by)\s+|(?:exiled?(?:\s+cards?)?|imprint(?:ed)?(?:\s+cards?)?)\s*[-:]\s*)/i, '')
    .replace(/\s*(?:'s)?\s*(?:exiled?(?:\s+cards?)?|imprint(?:ed)?(?:\s+cards?)?)\s*$/i, '')
    .replace(/\s*[-—–]\s*(?:exiled?(?:\s+cards?)?|imprint(?:ed)?(?:\s+cards?)?)\s*$/i, '')
    .replace(/\s*\(\s*(?:exile[ds]?|imprint(?:ed)?)\s*\)\s*$/i, '')
    .trim()
    .toLowerCase()
}

function candidatePermanentNames(card: CardView, perm: PermanentView): Set<string> {
  const out = new Set<string>()
  const rawNames = [card.name, card.displayName, card.displayFullName, card.alternateName, perm.secondCardFace?.name]
  for (const raw of rawNames) {
    if (typeof raw !== 'string') continue
    const cleaned = cleanCardLabel(raw).toLowerCase()
    if (cleaned.length >= 2 && cleaned !== '?') out.add(cleaned)
  }
  return out
}

function battlefieldHasId(bf: unknown, id: string): boolean {
  if (!bf || !id) return false
  if (Array.isArray(bf)) {
    return bf.some((item) => item && typeof item === 'object' && (item as CardView).id === id)
  }
  return id in (bf as Record<string, PermanentView>)
}

function isKnownOffBattlefield(card: CardView, effectiveId: string, game: GameView | null | undefined): boolean {
  if (card.zone && String(card.zone).toUpperCase() !== 'BATTLEFIELD') return true
  if (!game || !effectiveId) return false
  if (game.myHand && effectiveId in game.myHand) return true
  if (game.stack && effectiveId in game.stack) return true
  for (const hands of [game.opponentHands, game.watchedHands]) {
    for (const hand of Object.values(hands ?? {})) {
      if (hand && effectiveId in hand) return true
    }
  }
  for (const player of game.players ?? []) {
    if (
      (player.graveyard && effectiveId in player.graveyard)
      || (player.exile && effectiveId in player.exile)
      || (player.sideboard && effectiveId in player.sideboard)
      || (player.helperCards && effectiveId in player.helperCards)
    ) {
      return true
    }
  }
  return false
}

function canMatchGameExiles(card: CardView, effectiveId: string, game: GameView | null | undefined): boolean {
  if (!game?.exiles?.length) return false
  const players = game.players ?? []
  if (players.length === 0 || !effectiveId) return true
  const onAnyBattlefield = players.some((p) => battlefieldHasId(p.battlefield, effectiveId))
  if (onAnyBattlefield) return true
  if (card.controllerId && players.some((p) => p.playerId === card.controllerId)) {
    return false
  }
  const hasBattlefieldEntries = players.some((p) => {
    const bf = p.battlefield as unknown
    return Array.isArray(bf) ? bf.length > 0 : Object.keys((bf ?? {}) as object).length > 0
  })
  return !hasBattlefieldEntries
}

function zoneMatchesPermanent(
  zoneId: string | undefined,
  zoneName: string,
  candidateIds: readonly string[],
  candidates: Set<string>,
): boolean {
  if (zoneId && candidateIds.some((id) => id && zoneId === id)) return true
  const cleaned = cleanText(zoneName)
  if (!cleaned) return false
  const lower = cleaned.toLowerCase()
  if (SHARED_EXILE_ZONE_NAMES.has(lower) || PLAYER_EXILE_ZONE_RE.test(cleaned)) return false

  const baseName = normalizeZoneBaseName(cleaned)
  const zoneTags = [...cleaned.matchAll(HEX_TAG_ALL_RE)].map((m) => m[1].toLowerCase())
  const primaryId = candidateIds[0] ?? ''
  const shortId = primaryId.slice(0, 8).toLowerCase()

  if (zoneTags.length > 0) {
    if (shortId.length >= 3) {
      const anyTagMatchesId = zoneTags.some((tag) => {
        const prefixLen = Math.min(shortId.length, tag.length)
        return shortId.slice(0, prefixLen) === tag.slice(0, prefixLen)
      })
      if (!anyTagMatchesId) return false
      if (candidates.size === 0 || (baseName && candidates.has(baseName))) return true
      return [...candidates].some((name) => lower.includes(name))
    }
    return Boolean(baseName && candidates.has(baseName))
  }

  return Boolean(baseName && candidates.has(baseName))
}

function splitRuleCardNames(rhs: string): string[] {
  const chunks = rhs.split(/\n|;\s*|\s*\|\s*/).map((s) => s.trim()).filter(Boolean)
  const names: string[] = []
  for (const chunk of chunks) {
    const parts = /\[[0-9a-f]{3,8}\]\s*,\s*/i.test(chunk)
      ? chunk.split(/(?<=\[[0-9a-f]{3,8}\])\s*,\s*/i)
      : [chunk]
    for (const part of parts) {
      const cleaned = cleanCardLabel(part)
      if (cleaned && !EMPTY_VALUE_RE.test(cleaned)) names.push(cleaned)
    }
  }
  return names
}

/**
 * Extracts card names of exiled/imprinted cards associated with a battlefield permanent,
 * combining named/ID-linked `GameView.exiles` zones and XMage live `rules` info lines.
 */
export function associatedExiledCardNames(
  card: CardView | PermanentView | null | undefined,
  options: AssociatedExiledCardsOptions = {},
): string[] {
  if (!card || isAbilityCard(card)) return []
  const perm = card as PermanentView
  const effectiveId = String(card.id || options.cardId || '')
  const candidateIds = [effectiveId, String(card.id || ''), String(options.cardId || '')].filter(Boolean)
  const game = options.game
  if (isKnownOffBattlefield(card, effectiveId, game)) return []

  const faceDownLabel = options.faceDownLabel ?? '?'
  const candidates = candidatePermanentNames(card, perm)
  const fromExiles: string[] = []

  if (canMatchGameExiles(card, effectiveId, game)) {
    for (const zone of game?.exiles ?? []) {
      const cards = Object.values(zone?.cards ?? {})
      if (cards.length === 0) continue
      if (!zoneMatchesPermanent(zone.id, zone.name ?? '', candidateIds, candidates)) continue
      for (const exCard of cards) {
        if (!exCard) continue
        const raw = exCard.displayName || exCard.name || exCard.alternateName || ''
        if ((exCard.hideInfo || exCard.faceDown) && (!raw || raw === '?')) {
          fromExiles.push(faceDownLabel)
        } else {
          const label = cleanCardLabel(raw)
          fromExiles.push(label || faceDownLabel)
        }
      }
    }
  }

  const seenFromExiles = new Set(fromExiles.map((n) => n.toLowerCase()))
  const fromRules: string[] = []
  const selfName = cardName(card)

  for (const rawRule of card.rules ?? []) {
    const segments = String(rawRule).split(RULE_SPLIT_RE)
    for (const segment of segments) {
      const cleanedLine = unwrapOuterBrackets(cleanText(segment.replace(/\{this\}/gi, selfName)))
      if (!cleanedLine) continue
      const match = RULE_EXILE_RE.exec(cleanedLine)
      if (!match) continue
      const rhs = unwrapOuterBrackets(match[1].trim())
      if (!rhs || EMPTY_VALUE_RE.test(rhs) || PROSE_VALUE_RE.test(rhs)) continue
      for (const name of splitRuleCardNames(rhs)) {
        if (!seenFromExiles.has(name.toLowerCase())) fromRules.push(name)
      }
    }
  }

  return [...fromExiles, ...fromRules]
}
