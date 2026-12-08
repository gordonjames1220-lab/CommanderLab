import type { CardView, GameView, PermanentView } from '../net/types'
import { cardName, isAbilityCard } from '../cards/cardImages'

const SHARED_EXILE_ZONE_NAMES = new Set(['permanent - exile', 'exile'])
const PLAYER_EXILE_ZONE_RE = /^(?:suspended cards of|plots of|on an adventure from|foretold cards of)\b/i
const HEX_TAG_RE = /\[([0-9a-f]{3,8})\]/i
const HEX_TAG_GLOBAL_RE = /\s*\[[0-9a-f]{3,8}\]/gi
const RULE_EXILE_RE = /^(?:imprinted(?:\s+cards?)?|exiled(?:\s+cards?)?(?:\s+(?:with|by|under)\s+[^:]+)?)\s*:\s*(.+)$/i
const EMPTY_VALUE_RE = /^(?:none|nothing|empty|null|-|—)$/i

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
    .replace(/^ICON_(?:GOOD|BAD|REQUIRE|RESTRICT)\s*/, '')
    .replace(/\s+/g, ' ')
    .trim()
}

function cleanCardLabel(raw: string): string {
  return cleanText(raw).replace(HEX_TAG_GLOBAL_RE, '').trim()
}

function normalizeZoneBaseName(raw: string): string {
  return cleanText(raw)
    .replace(HEX_TAG_GLOBAL_RE, '')
    .replace(/^(?:exiled\s+(?:with|by)\s+|imprinted\s+(?:on|by)\s+|exile\s+(?:of|for)\s+)/i, '')
    .replace(/\s*-\s*(?:exiled?(?:\s+cards?)?|imprint(?:ed)?(?:\s+cards?)?)\s*$/i, '')
    .trim()
    .toLowerCase()
}

function candidatePermanentNames(card: CardView, perm: PermanentView): Set<string> {
  const out = new Set<string>()
  const rawNames = [card.name, card.displayName, card.alternateName, perm.secondCardFace?.name]
  for (const raw of rawNames) {
    if (typeof raw !== 'string') continue
    const cleaned = cleanCardLabel(raw).toLowerCase()
    if (cleaned.length >= 2 && cleaned !== '?') out.add(cleaned)
  }
  return out
}

function isKnownOffBattlefield(card: CardView, effectiveId: string, game: GameView | null | undefined): boolean {
  if (card.zone && String(card.zone).toUpperCase() !== 'BATTLEFIELD') return true
  if (!game || !effectiveId) return false
  if (game.myHand && effectiveId in game.myHand) return true
  if (game.stack && effectiveId in game.stack) return true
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

function canMatchGameExiles(effectiveId: string, game: GameView | null | undefined): boolean {
  if (!game?.exiles?.length) return false
  const players = game.players ?? []
  if (players.length === 0 || !effectiveId) return true
  const hasBattlefieldEntries = players.some((p) => p.battlefield != null && Object.keys(p.battlefield).length > 0)
  if (!hasBattlefieldEntries) return true
  return players.some((p) => p.battlefield != null && effectiveId in p.battlefield)
}

function zoneMatchesPermanent(
  zoneId: string | undefined,
  zoneName: string,
  effectiveId: string,
  candidates: Set<string>,
): boolean {
  if (effectiveId && zoneId && zoneId === effectiveId) return true
  const cleaned = cleanText(zoneName)
  if (!cleaned) return false
  const lower = cleaned.toLowerCase()
  if (SHARED_EXILE_ZONE_NAMES.has(lower) || PLAYER_EXILE_ZONE_RE.test(cleaned)) return false

  const baseName = normalizeZoneBaseName(cleaned)
  const tagMatch = HEX_TAG_RE.exec(cleaned)
  const zoneTag = tagMatch?.[1]?.toLowerCase() ?? ''
  const shortId = effectiveId.slice(0, 8).toLowerCase()

  if (zoneTag) {
    if (shortId.length >= 3) {
      const prefixLen = Math.min(shortId.length, zoneTag.length)
      if (shortId.slice(0, prefixLen) !== zoneTag.slice(0, prefixLen)) return false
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
  const effectiveId = String(card.id ?? options.cardId ?? '')
  const game = options.game
  if (isKnownOffBattlefield(card, effectiveId, game)) return []

  const faceDownLabel = options.faceDownLabel ?? '?'
  const candidates = candidatePermanentNames(card, perm)
  const fromExiles: string[] = []

  if (canMatchGameExiles(effectiveId, game)) {
    for (const zone of game?.exiles ?? []) {
      const cards = Object.values(zone?.cards ?? {})
      if (cards.length === 0) continue
      if (!zoneMatchesPermanent(zone.id, zone.name ?? '', effectiveId, candidates)) continue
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

  for (const rawLine of card.rules ?? []) {
    const cleanedLine = cleanText(String(rawLine).replace(/\{this\}/gi, selfName))
    if (!cleanedLine) continue
    const match = RULE_EXILE_RE.exec(cleanedLine)
    if (!match) continue
    const rhs = match[1].trim()
    if (!rhs || EMPTY_VALUE_RE.test(rhs)) continue
    for (const name of splitRuleCardNames(rhs)) {
      if (!seenFromExiles.has(name.toLowerCase())) fromRules.push(name)
    }
  }

  return [...fromExiles, ...fromRules]
}
