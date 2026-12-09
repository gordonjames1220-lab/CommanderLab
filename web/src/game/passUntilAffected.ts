import type { CardView, GameView } from '../net/types'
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

function isManaAbilityOnlyStackEntry(card: CardView | undefined): boolean {
  if (!card?.isAbility) return false
  const text = `${card.displayName ?? ''} ${card.name ?? ''}`.trim()
  return text.length > 0 && MANA_ABILITY_RE.test(text)
}

/**
 * True when any spell (including non-targeted mass effects/boardwipes) or
 * non-mana ability is currently on the stack.
 */
export function hasNonManaStackItem(game: GameView | null | undefined): boolean {
  const stack = game?.stack
  if (!stack) return false
  return Object.values(stack).some((card) => !isManaAbilityOnlyStackEntry(card))
}

/**
 * True when blockers are requested from the local player or attackers are
 * declared against the local player or any permanent they control (such as a planeswalker).
 */
export function combatAffectsLocalPlayer(
  game: GameView | null | undefined,
  combat?: { mode: 'attack' | 'block'; selectable: readonly string[] } | null,
): boolean {
  if (!game) return false
  if (combat?.mode === 'block') return true
  if (game.step === 'DECLARE_BLOCKERS' && (combat?.selectable.length ?? 0) > 0) return true

  const me = game.players?.find((p) => p.controlled)
  if (!me) return false

  const myProtectedIds = new Set<string>([
    me.playerId,
    ...Object.keys(me.battlefield ?? {}),
  ])

  for (const group of game.combat ?? []) {
    const record = group as Record<string, unknown>
    const attackers = extractIdList(record.attackers)
    if (attackers.length === 0) continue

    const defenders = [
      ...extractIdList(record.defenders),
      ...(typeof record.defenderId === 'string' && record.defenderId ? [record.defenderId] : []),
    ]
    if (defenders.some((id) => myProtectedIds.has(id))) return true
    if (defenders.length === 0 && (game.players?.length ?? 0) === 2 && !me.isActive) {
      return true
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

  if (hasNonManaStackItem(ctx.game)) return 'stack'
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
