import type { CardView, GameView, PlayerView } from '../net/types'
import { isAbilityCard } from '../cards/cardImages'
import { protectorName } from '../board/designations'
import { stackTargetIds } from '../board/stackEntries'
import type { FeedbackPrompt } from './feedback'
import { MANA_ABILITY_RE } from './smartStops'
import {
  isSeatStopArmed,
  resolveActivePlayerId,
  seatStepKeyForWireStep,
  type SeatPhaseStopsByPlayer,
} from './seatPhaseStops'
import { isControllingPriority } from '../state/control'

export type PassUntilAffectedStopReason =
  | 'prompt'
  | 'held-priority'
  | 'stack'
  | 'combat'
  | 'my-turn'
  | 'phase-stop'

export interface PassUntilAffectedContext {
  game: GameView
  feedback: FeedbackPrompt | null
  userRequest: unknown
  combat: { mode: 'attack' | 'block'; selectable: readonly string[] } | null
  rollbackVoting: boolean
  seatPhaseStops: SeatPhaseStopsByPlayer
  localPriorityHeldByAction: boolean
}

interface LocalPlayerIds {
  ownedOrControlledIds: Set<string>
  combatProtectedIds: Set<string>
  combatProtectedNames: Set<string>
  shortIdLabels: Map<string, string[]>
  hasCounters: boolean
}

const TARGET_ANNOTATION_RE = /^Target(?:\s+on\s+stack)?\s*:/i
const MANA_ABILITY_TYPE_RE = /^(?:triggered\s+)?mana$/i

const MASS_BOARD_SUBJECT =
  '(?:other\\s+)?(?:nonland\\s+|noncreature\\s+|nonartifact\\s+|nonenchantment\\s+|nontoken\\s+|attacking\\s+|blocking\\s+|tapped\\s+|untapped\\s+|multicolored\\s+|monocolored\\s+|colored\\s+|colorless\\s+|legendary\\s+|historic\\s+|basic\\s+|nonbasic\\s+|white\\s+|blue\\s+|black\\s+|red\\s+|green\\s+)*(?:creatures?|permanents?|lands?|artifacts?|enchantments?|planeswalkers?|battles?|tokens?|graveyards?|cards?\\s+(?:in|from)\\s+(?:all\\s+|each\\s+(?:player\'s|opponent\'s)\\s+)?graveyards?)'

const MASS_BOARD_ACTION_RE = new RegExp(
  `\\b(?:all|each|every)\\s+${MASS_BOARD_SUBJECT}(?!\\s+(?:you\\s+control|you\\s+own|target\\s+(?:player|opponent)\\s+controls|in\\s+your\\b|from\\s+your\\b))`,
  'i',
)

const MASS_PLAYER_EFFECT_RE =
  /\b(?:each|all|every)\s+(?:other\s+)?(?:players?|opponents?)\b[^.]*\b(?:sacrifices?|discards?|exiles?|mills?|loses?|gains?|draws?|takes?|pays?|gets?|receives?|shuffles?|puts?|returns?|chooses?|reveals?|can't|cannot|may\s+not|life|damage|poison)\b/i

const GLOBAL_RESET_RE =
  /\b(?:(?:destroy|exile|sacrifice|return|shuffle|tap|untap|bury)\s+(?:all|each)\b(?!\s+(?:[a-z]+\s+)*(?:you\s+control|you\s+own|target\s+(?:player|opponent)\s+controls|cards?\s+(?:in|from)\s+your\b))|exchange\s+control\s+of\s+all|gain\s+control\s+of\s+all|each\s+player\s+exchanges|restart\s+the\s+game|end\s+the\s+turn)\b/i

const GLOBAL_LIFE_TOTAL_RE =
  /\b(?:(?:each|all|every)\s+(?:other\s+)?(?:players?|opponents?)(?:'s|s')?\s+life\s+totals?|exchange\s+life\s+totals?\s+with\s+(?:each|all))\b/i

const MASS_DAMAGE_LIFE_POISON_RE =
  /\b(?:deals?\b[^.]*\bdamage\s+to\s+(?:each|all|every)\s+(?:other\s+)?(?:players?|opponents?)|(?:each|all|every)\s+(?:other\s+)?(?:players?|opponents?)\s+(?:loses?|pays?)\b[^.]*\blife|(?:each|all|every)\s+(?:other\s+)?(?:players?|opponents?)\s+(?:gets?|receives?)\b[^.]*\bpoison)\b/i

const OPPONENT_TRIGGER_HARM_RE =
  /\bwhenever\s+(?:an\s+opponent|a\s+player)\s+(?:casts?|activates?|draws?|taps?|attacks?)\b[^.]*\b(?:loses?\s+[^.]*\blife|deals?\s+[^.]*\bdamage|poison|sacrifices?|discards?|unless\s+that\s+player\s+pays)\b/i

const OPPONENT_RESTRICTION_RE =
  /\b(?:your\s+opponents?|each\s+opponent|all\s+opponents?)\b[^.]*\b(?:can't|cannot|may\s+not|can\b[^.]*\bonly|cost\s+\{[^}]+\}\s+more|lose\s+all\s+abilities|don't\s+untap|do\s+not\s+untap|enter(?:s)?\s+(?:the\s+battlefield\s+)?tapped|sacrifices?|discards?|mills?|exiles?)\b/i

const OPPONENT_BOARD_ALTER_RE =
  /(?:\b(?:each|all|every)\s+(?:other\s+)?(?:nonland\s+|noncreature\s+|nonartifact\s+|nonenchantment\s+|nontoken\s+)*(?:creatures?|permanents?|lands?|artifacts?|enchantments?|planeswalkers?|battles?|spells?|cards?)|\b(?:creatures|permanents|lands|artifacts|enchantments|planeswalkers|battles|spells|cards))\s+(?:your\s+opponents?\s+control|opponents?\s+control|you\s+don't\s+control|your\s+opponents?\s+cast|opponents?\s+cast)\b/i

const SYMMETRIC_PLAYER_RESTRICTION_RE =
  /\b(?:players|each\s+player|all\s+players)\s+(?:can't|cannot|may\s+not|can\b[^.]*\bonly|don't\s+untap|do\s+not\s+untap)\b/i

const GLOBAL_SPELL_TAX_OR_LOCK_RE =
  /\b(?:noncreature\s+spells|creature\s+spells|instant\s+spells|sorcery\s+spells|artifact\s+spells|enchantment\s+spells|spells)\b[^.]*\b(?:can't\s+be\s+cast|cannot\s+be\s+cast|cost\s+\{[^}]+\}\s+more|cost\s+\{\d+\}\s+more|are\s+countered|exile)\b/i

const GLOBAL_ABILITY_LOCK_RE =
  /\b(?:(?:activated\s+abilities|triggered\s+abilities|mana\s+abilities|abilities\s+of\s+(?:artifacts?|creatures?|enchantments?|lands?|planeswalkers?|permanents?))\b[^.]*\b(?:can't\s+be\s+activated|cannot\s+be\s+activated|cost\s+\{[^}]+\}\s+more|don't\s+trigger)|don't\s+cause\s+abilities\s+to\s+trigger|abilities\s+don't\s+trigger)\b/i

const GLOBAL_PERMANENT_ALTER_RE =
  /\b(?:nonbasic\s+lands|all\s+lands|lands|all\s+creatures|creatures|all\s+permanents|permanents|all\s+artifacts|artifacts|all\s+enchantments|enchantments|all\s+planeswalkers|planeswalkers)\b[^.]*\b(?:are\s+(?:mountains|islands|plains|swamps|forests|wastes|creatures|artifacts)|lose\s+all\s+abilities|have\s+base\s+power|don't\s+untap|do\s+not\s+untap|enter(?:s)?\s+(?:the\s+battlefield\s+)?tapped|can't\s+attack|can't\s+block|can't\s+be\s+activated)\b/i

const GLOBAL_STACK_COUNTER_RE = /\bcounter\s+(?:all|each)\b/i

const MASS_EFFECT_NAME_FALLBACK_RE =
  /\b(?:wrath of god|day of judgment|damnation|farewell|supreme verdict|armageddon|ravages of war|obliterate|jokulhaups|blasphemous act|toxic deluge|austere command|merciless eviction|cleansing nova|depopulate|sunfall|vanquish the horde|hour of revelation|doomskar|living death|terminus|evacuation|upheaval|shatterstorm|bane of progress|cyclonic rift|vandalblast|balance|meathook massacre|ruinous ultimatum)\b/i

function extractIdList(raw: unknown): string[] {
  if (Array.isArray(raw)) {
    const ids: string[] = []
    for (const entry of raw) {
      if (typeof entry === 'string' && entry) {
        ids.push(entry)
      } else if (entry && typeof entry === 'object') {
        const rec = entry as Record<string, unknown>
        const candidate = typeof rec.id === 'string'
          ? rec.id
          : typeof rec.playerId === 'string'
            ? rec.playerId
            : null
        if (candidate) ids.push(candidate)
      }
    }
    return ids
  }
  if (raw && typeof raw === 'object') {
    return Object.keys(raw as Record<string, unknown>)
  }
  return []
}

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

function stripHtml(raw: string): string {
  return raw
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/&mdash;/gi, '—')
    .replace(/&ndash;/gi, '-')
    .replace(/&bull;/gi, '•')
    .replace(/&amp;/gi, '&')
    .replace(/&nbsp;/gi, ' ')
    .replace(/<[^>]+>/g, '')
    .trim()
}

function isManaAbilityOnlyStackEntry(card: CardView | undefined): boolean {
  if (!card) return false
  const isAbility = card.isAbility === true || isAbilityCard(card) || Boolean(card.abilityType)
  if (!isAbility) return false
  if (typeof card.abilityType === 'string' && MANA_ABILITY_TYPE_RE.test(card.abilityType.trim())) {
    return true
  }
  const text = [card.displayName, card.name, ...(card.rules ?? [])]
    .filter((v): v is string => typeof v === 'string' && v.trim().length > 0)
    .map(stripHtml)
    .join(' ')
    .trim()
  return text.length > 0 && MANA_ABILITY_RE.test(text)
}

function isControlledByMe(card: CardView, me: PlayerView): boolean {
  if (card.controllerId && card.controllerId === me.playerId) return true
  if (card.controllerName && me.name && card.controllerName === me.name) return true
  const src = card.sourceCard
  if (src?.controllerId && src.controllerId === me.playerId) return true
  if (src?.controllerName && me.name && src.controllerName === me.name) return true
  return false
}

function addZoneEntries(
  zone: unknown,
  ids: Set<string>,
  shortLabels: Map<string, string[]>,
): void {
  if (!zone || typeof zone !== 'object') return
  const pairs: Array<[string | undefined, unknown]> = Array.isArray(zone)
    ? zone.map((item) => [undefined, item])
    : Object.entries(zone as Record<string, unknown>)
  for (const [key, value] of pairs) {
    const card = value && typeof value === 'object' ? (value as Partial<CardView>) : null
    const id = card?.id ?? key
    if (typeof id === 'string' && id) {
      ids.add(id)
      const label = (card?.displayName || card?.name || '').trim()
      if (label && id.length >= 3) {
        const short = id.slice(0, 3).toLowerCase()
        const existing = shortLabels.get(short) ?? []
        existing.push(label.toLowerCase())
        shortLabels.set(short, existing)
      }
    }
  }
}

function collectLocalPlayerIds(game: GameView, me: PlayerView): LocalPlayerIds {
  const ownedOrControlledIds = new Set<string>()
  const combatProtectedIds = new Set<string>()
  const combatProtectedNames = new Set<string>()
  const shortIdLabels = new Map<string, string[]>()
  let hasCounters = (me.counters?.length ?? 0) > 0

  if (me.playerId) {
    ownedOrControlledIds.add(me.playerId)
    combatProtectedIds.add(me.playerId)
  }
  if (me.name) {
    combatProtectedNames.add(me.name)
  }

  const players = game.players ?? []
  const twoPlayerGame = players.length === 2

  for (const player of players) {
    for (const [key, perm] of Object.entries(player.battlefield ?? {})) {
      const id = perm?.id || key
      const mine =
        player.controlled === true
        || player.playerId === me.playerId
        || perm?.controlled === true
        || perm?.controllerId === me.playerId
        || (Boolean(me.name) && perm?.nameOwner === me.name)
        || (twoPlayerGame && player !== me && perm?.controlledByOwner === false)

      if (mine) {
        ownedOrControlledIds.add(key)
        if (id) ownedOrControlledIds.add(id)
        combatProtectedIds.add(key)
        if (id) combatProtectedIds.add(id)
        if (player.controlled || perm?.controlled || perm?.controllerId === me.playerId) {
          if ((perm?.counters?.length ?? 0) > 0) hasCounters = true
        }
        const label = (perm?.displayName || perm?.name || '').trim()
        if (id && label && id.length >= 3) {
          const short = id.slice(0, 3).toLowerCase()
          const existing = shortIdLabels.get(short) ?? []
          existing.push(label.toLowerCase())
          shortIdLabels.set(short, existing)
        }
      } else if (
        Boolean(me.name)
        && perm?.cardTypes?.includes('BATTLE')
        && protectorName(perm.rules) === me.name
      ) {
        combatProtectedIds.add(key)
        if (id) combatProtectedIds.add(id)
      }
    }
  }

  addZoneEntries(me.graveyard, ownedOrControlledIds, shortIdLabels)
  addZoneEntries(me.exile, ownedOrControlledIds, shortIdLabels)
  addZoneEntries(me.sideboard, ownedOrControlledIds, shortIdLabels)
  addZoneEntries(me.helperCards, ownedOrControlledIds, shortIdLabels)
  addZoneEntries(me.commandList, ownedOrControlledIds, shortIdLabels)
  if (me.topCard) addZoneEntries([me.topCard], ownedOrControlledIds, shortIdLabels)
  addZoneEntries(game.myHand, ownedOrControlledIds, shortIdLabels)
  addZoneEntries(game.myHelperEmblems, ownedOrControlledIds, shortIdLabels)

  for (const exile of game.exiles ?? []) {
    const exileOwned = Boolean(me.name && exile.name && exile.name.includes(me.name))
    if (exileOwned) {
      addZoneEntries(exile.cards, ownedOrControlledIds, shortIdLabels)
      continue
    }
    for (const [key, card] of Object.entries(exile.cards ?? {})) {
      if (
        card?.controllerId === me.playerId
        || (Boolean(me.name) && card?.controllerName === me.name)
      ) {
        addZoneEntries({ [key]: card }, ownedOrControlledIds, shortIdLabels)
      }
    }
  }

  for (const [id, entry] of Object.entries(game.stack ?? {})) {
    if (entry && isControlledByMe(entry, me)) {
      addZoneEntries({ [id]: entry }, ownedOrControlledIds, shortIdLabels)
    }
  }

  return {
    ownedOrControlledIds,
    combatProtectedIds,
    combatProtectedNames,
    shortIdLabels,
    hasCounters,
  }
}

function textMentionsLocalTarget(
  text: string,
  me: PlayerView,
  shortIdLabels: Map<string, string[]>,
): boolean {
  const lower = text.toLowerCase()
  if (me.name) {
    const playerTokenRe = new RegExp(`(?:^|[:\\s,])${escapeRegExp(me.name.toLowerCase())}(?:\\s*:|\\s*$|[,])`, 'i')
    if (playerTokenRe.test(text)) return true
  }
  const shortTagRe = /\[([0-9a-f]{3,})\]/gi
  let match: RegExpExecArray | null
  while ((match = shortTagRe.exec(lower)) !== null) {
    const labels = shortIdLabels.get(match[1].slice(0, 3))
    if (!labels) continue
    if (labels.some((name) => lower.includes(name))) return true
  }
  return false
}

function stackItemTargetsLocalPlayer(
  card: CardView,
  me: PlayerView,
  ids: LocalPlayerIds,
): boolean {
  const targetIds = stackTargetIds(card)
  if (targetIds.some((id) => ids.ownedOrControlledIds.has(id))) {
    return true
  }
  if (targetIds.length > 0) {
    return false
  }

  for (const icon of card.cardIcons ?? []) {
    if (!icon?.hint) continue
    if (icon.cardIconType && icon.cardIconType !== 'OTHER_HAS_TARGETS') continue
    for (const line of stripHtml(icon.hint).split('\n')) {
      const trimmed = line.trim()
      if (!trimmed || /^Has \d+ target/i.test(trimmed)) continue
      if (textMentionsLocalTarget(trimmed, me, ids.shortIdLabels)) return true
    }
  }

  for (const rawRule of card.rules ?? []) {
    if (typeof rawRule !== 'string') continue
    const plain = stripHtml(rawRule)
    if (TARGET_ANNOTATION_RE.test(plain) && textMentionsLocalTarget(plain, me, ids.shortIdLabels)) {
      return true
    }
  }

  return false
}

function normalizeRuleClauses(
  card: CardView,
  hasExplicitTargets: boolean,
): { clauses: string[]; rawRulesEmpty: boolean } {
  const rawLines = (card.rules?.length ? card.rules : card.ability?.rules) ?? []
  const effectLines = rawLines.filter((line) => {
    if (typeof line !== 'string') return false
    const plain = stripHtml(line)
    return plain.length > 0 && !TARGET_ANNOTATION_RE.test(plain)
  })

  const overloaded =
    !hasExplicitTargets
    && effectLines.some((line) => /\boverload\b/i.test(stripHtml(line)))

  const clauses: string[] = []
  for (const line of effectLines) {
    let text = stripHtml(line).replace(/\([^)]*\)/g, ' ')
    if (overloaded) {
      text = text.replace(/\btarget\b/gi, 'each')
    }
    for (const part of text.split(/[\n.;•—]+/)) {
      const trimmed = part.replace(/\s+/g, ' ').trim()
      if (trimmed) clauses.push(trimmed)
    }
  }

  return { clauses, rawRulesEmpty: effectLines.length === 0 }
}

function isSelfControlledOnlyClause(clause: string): boolean {
  return /\b(?:spells\s+you\s+(?:cast|control)|(?:creatures?|permanents?|lands?|artifacts?|enchantments?|planeswalkers?|abilities)\s+you\s+control)\b/i.test(clause)
    && !/\b(?:opponents?|you\s+don't\s+control|each\s+player|all\s+players|all\s+creatures|all\s+lands|all\s+permanents|all\s+artifacts|all\s+enchantments|all\s+graveyards)\b/i.test(clause)
}

function clauseAffectsLocalPlayer(
  clause: string,
  controlledByMe: boolean,
  hasCounters: boolean,
): boolean {
  if (
    MASS_BOARD_ACTION_RE.test(clause)
    || MASS_PLAYER_EFFECT_RE.test(clause)
    || GLOBAL_RESET_RE.test(clause)
    || GLOBAL_LIFE_TOTAL_RE.test(clause)
    || MASS_DAMAGE_LIFE_POISON_RE.test(clause)
    || GLOBAL_STACK_COUNTER_RE.test(clause)
  ) {
    return true
  }

  if (hasCounters && /\bproliferate\b/i.test(clause)) {
    return true
  }

  if (SYMMETRIC_PLAYER_RESTRICTION_RE.test(clause) || GLOBAL_ABILITY_LOCK_RE.test(clause)) {
    return true
  }

  if (!controlledByMe) {
    if (
      OPPONENT_TRIGGER_HARM_RE.test(clause)
      || OPPONENT_RESTRICTION_RE.test(clause)
      || OPPONENT_BOARD_ALTER_RE.test(clause)
    ) {
      return true
    }

    if (
      !isSelfControlledOnlyClause(clause)
      && (GLOBAL_SPELL_TAX_OR_LOCK_RE.test(clause) || GLOBAL_PERMANENT_ALTER_RE.test(clause))
    ) {
      return true
    }
  }

  return false
}

export function stackItemAffectsLocalPlayer(
  card: CardView | undefined,
  game: GameView,
  me: PlayerView,
  ids: LocalPlayerIds = collectLocalPlayerIds(game, me),
): boolean {
  if (!card || isManaAbilityOnlyStackEntry(card)) return false

  if (stackItemTargetsLocalPlayer(card, me, ids)) return true

  const targetIds = stackTargetIds(card)
  const controlledByMe = isControlledByMe(card, me)
  const { clauses, rawRulesEmpty } = normalizeRuleClauses(card, targetIds.length > 0)

  if (clauses.some((clause) => clauseAffectsLocalPlayer(clause, controlledByMe, ids.hasCounters))) {
    return true
  }

  if (rawRulesEmpty && targetIds.length === 0) {
    const name = `${card.displayName ?? ''} ${card.name ?? ''}`.trim()
    if (name && MASS_EFFECT_NAME_FALLBACK_RE.test(name)) return true
  }

  return false
}

/**
 * True when any spell or non-mana ability on the stack targets the local player
 * or their permanents/zones, is a boardwipe/mass/global effect, deals damage/life
 * loss/poison to the local player, or alters/restricts their permanents/spells.
 */
export function stackAffectsLocalPlayer(game: GameView | null | undefined): boolean {
  const stack = game?.stack
  if (!game || !stack) return false
  const entries = Object.values(stack)
  if (entries.length === 0) return false

  const me = game.players?.find((p) => p.controlled)
  if (!me) return false

  const ids = collectLocalPlayerIds(game, me)
  return entries.some((card) => stackItemAffectsLocalPlayer(card, game, me, ids))
}

/**
 * True when blockers can be declared by the local player or combat declares
 * attackers against the local player, their planeswalkers, or their battles.
 */
export function combatAffectsLocalPlayer(
  game: GameView | null | undefined,
  combat?: { mode: 'attack' | 'block'; selectable: readonly string[] } | null,
): boolean {
  if (!game) return false
  if (combat?.mode === 'block' && combat.selectable.length > 0) return true
  if (game.step === 'DECLARE_BLOCKERS' && (combat?.selectable.length ?? 0) > 0) return true

  const me = game.players?.find((p) => p.controlled)
  if (!me) return false

  const { combatProtectedIds, combatProtectedNames } = collectLocalPlayerIds(game, me)

  for (const group of game.combat ?? []) {
    const record = group as Record<string, unknown>
    const attackers = extractIdList(record.attackers)
    if (attackers.length === 0) continue

    const defenders = [
      ...extractIdList(record.defenders),
      ...(typeof record.defenderId === 'string' && record.defenderId ? [record.defenderId] : []),
    ]
    if (defenders.some((id) => combatProtectedIds.has(id))) return true
    if (defenders.length === 0) {
      if (typeof record.defenderName === 'string' && record.defenderName && combatProtectedNames.has(record.defenderName)) {
        return true
      }
      if ((game.players?.length ?? 0) === 2 && !me.isActive) {
        return true
      }
    }
  }
  return false
}

export function passUntilAffectedStopReason(
  ctx: PassUntilAffectedContext,
): PassUntilAffectedStopReason | null {
  if (ctx.feedback || ctx.userRequest || ctx.rollbackVoting) return 'prompt'
  if (ctx.localPriorityHeldByAction || isControllingPriority(ctx.game)) return 'held-priority'

  const me = ctx.game.players?.find((p) => p.controlled)
  if (!me) return null

  if (stackAffectsLocalPlayer(ctx.game)) return 'stack'
  if (combatAffectsLocalPlayer(ctx.game, ctx.combat)) return 'combat'

  if (me.isActive || (ctx.game.activePlayerId != null && ctx.game.activePlayerId === me.playerId)) {
    return 'my-turn'
  }

  const activeId = resolveActivePlayerId(ctx.game)
  const seatStep = seatStepKeyForWireStep(ctx.game.step)
  if (activeId && seatStep && isSeatStopArmed(ctx.seatPhaseStops[activeId]?.[seatStep])) {
    return 'phase-stop'
  }

  return null
}
