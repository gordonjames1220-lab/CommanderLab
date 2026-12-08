import type { GameEndInfo, GameView } from '../net/types'
import type { FeedbackOption, FeedbackPrompt } from './feedback'
import type { UserRequestView } from '../state/slices/game'

export const MAX_LOOP_HISTORY = 24
export const MAX_RECORDED_LOOP_STEPS = 16
export const MAX_LOOP_ITERATIONS = 10_000_000
export const LOOP_PRESET_COUNTS = [10, 50, 100, 500, 1000, 10000] as const

export type LoopStep =
  | { kind: 'uuid'; uuid: string; label: string }
  | { kind: 'pass'; requiresStack?: boolean; label: string }
  | { kind: 'option'; method: string; optionId: string; optionLabel: string; label: string }

export type ActionLoopStatus = 'idle' | 'running' | 'completed' | 'stopped' | 'cancelled'

export type ActionLoopStopReason =
  | 'opponent_priority'
  | 'prompt'
  | 'unavailable'
  | 'no_progress'
  | 'non_loopable'
  | 'turn_or_step_changed'
  | 'error'
  | 'game_over'
  | 'cancelled'

export interface ActionLoopState {
  recording: boolean
  recordedSteps: LoopStep[]
  recentActions: LoopStep[]
  recentGameId: string | null
  recentTurn: number | null
  status: ActionLoopStatus
  runSteps: LoopStep[]
  targetIterations: number
  completedIterations: number
  stepIndex: number
  startTurn: number | null
  startStep: string | null
  stopReason: ActionLoopStopReason | null
  stopDetail: string | null
  awaitingServer: boolean
  iterationBaseline: string | null
  panelOpen: boolean
}

export const INITIAL_ACTION_LOOP_STATE: ActionLoopState = {
  recording: false,
  recordedSteps: [],
  recentActions: [],
  recentGameId: null,
  recentTurn: null,
  status: 'idle',
  runSteps: [],
  targetIterations: 10,
  completedIterations: 0,
  stepIndex: 0,
  startTurn: null,
  startStep: null,
  stopReason: null,
  stopDetail: null,
  awaitingServer: false,
  iterationBaseline: null,
  panelOpen: false,
}

export interface LoopSafetyContext {
  gameId: string | null
  game: GameView | null
  feedback: FeedbackPrompt | null
  playableIds: string[]
  userRequest: UserRequestView | null
  rollbackVoteBlocking: boolean
  gameEnd: GameEndInfo | null
  waitingFor: string | null
}

export type LoopEvaluation =
  | { kind: 'dispatch'; action: { kind: 'uuid'; uuid: string } | { kind: 'pass' } | { kind: 'option'; option: FeedbackOption; mode: FeedbackPrompt['mode'] } }
  | { kind: 'wait' }
  | { kind: 'stop'; reason: ActionLoopStopReason; detail: string | null }

export function normalizeLoopOptionLabel(label: string): string {
  return label
    .replace(/<[^>]*>/g, '')
    .replace(/\s*\[[0-9a-f]{3,8}\]/gi, '')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase()
}

export function stepSignature(step: LoopStep): string {
  switch (step.kind) {
    case 'uuid':
      return `u:${step.uuid}`
    case 'pass':
      return 'p'
    case 'option':
      return `o:${step.method}:${normalizeLoopOptionLabel(step.optionLabel)}`
  }
}

/**
 * Detects a repeating action cycle at the tail of the player's recent actions
 * (shortest period k in [1..10] repeated at least twice back-to-back).
 * A trivial single `pass` repeat (`[pass, pass]`) is ignored.
 */
export function detectRepeatedLoop(history: readonly LoopStep[]): LoopStep[] | null {
  const maxPeriod = Math.min(10, Math.floor(history.length / 2))
  for (let k = 1; k <= maxPeriod; k++) {
    const startB = history.length - k
    const startA = startB - k
    let match = true
    for (let i = 0; i < k; i++) {
      if (stepSignature(history[startA + i]) !== stepSignature(history[startB + i])) {
        match = false
        break
      }
    }
    if (!match) continue
    if (k === 1 && history[startB].kind === 'pass') continue
    return history.slice(startB)
  }
  return null
}

/** Returns explicitly recorded steps if available, otherwise any auto-detected loop. */
export function suggestedLoopSteps(loop: Pick<ActionLoopState, 'recordedSteps' | 'recentActions'>): LoopStep[] | null {
  if (loop.recordedSteps.length > 0) return loop.recordedSteps
  return detectRepeatedLoop(loop.recentActions)
}

export function clampLoopIterations(raw: number): number {
  if (!Number.isFinite(raw)) return 1
  return Math.max(1, Math.min(MAX_LOOP_ITERATIONS, Math.floor(raw)))
}

export type LoopValidationResult =
  | { ok: true }
  | { ok: false; reason: ActionLoopStopReason; detail: string | null }

/** Checks that an individual loop step carries the identifiers required to dispatch safely. */
export function isValidLoopStep(step: LoopStep): boolean {
  switch (step.kind) {
    case 'uuid':
      return typeof step.uuid === 'string' && step.uuid.trim().length > 0
    case 'option':
      return (
        typeof step.method === 'string' &&
        step.method.trim().length > 0 &&
        (step.optionId.trim().length > 0 || normalizeLoopOptionLabel(step.optionLabel).length > 0)
      )
    case 'pass':
      return true
  }
}

/**
 * Validates that a candidate sequence can actually repeat safely (non-empty, bounded length,
 * valid step payloads, at least one non-pass action, and optional live precondition checks).
 */
export function validateLoopSequence(
  steps: readonly LoopStep[],
  ctx?: Partial<LoopSafetyContext>,
): LoopValidationResult {
  if (steps.length === 0) {
    return { ok: false, reason: 'non_loopable', detail: 'empty' }
  }
  if (steps.length > MAX_RECORDED_LOOP_STEPS) {
    return { ok: false, reason: 'non_loopable', detail: 'too_long' }
  }
  if (!steps.every(isValidLoopStep)) {
    return { ok: false, reason: 'non_loopable', detail: 'invalid_step' }
  }
  if (!steps.some((step) => step.kind !== 'pass')) {
    return { ok: false, reason: 'non_loopable', detail: 'pass_only' }
  }

  if (ctx?.gameEnd != null) {
    return { ok: false, reason: 'game_over', detail: null }
  }

  if (ctx?.game != null) {
    const me = ctx.game.players?.find((p) => p.controlled)
    if (!me) {
      return { ok: false, reason: 'unavailable', detail: null }
    }
    const opp = findOpponentPriorityName(ctx.game, ctx.waitingFor)
    if (opp) {
      return { ok: false, reason: 'opponent_priority', detail: opp }
    }
    if (ctx.rollbackVoteBlocking || ctx.userRequest != null) {
      return { ok: false, reason: 'prompt', detail: null }
    }

    const first = steps[0]
    if (ctx.feedback != null) {
      if (
        first.kind === 'option' &&
        ctx.feedback.method === first.method &&
        ctx.feedback.method === 'GAME_CHOOSE_ABILITY' &&
        findMatchingLoopOption(ctx.feedback.options, first)
      ) {
        return { ok: true }
      }
      return { ok: false, reason: 'prompt', detail: ctx.feedback.message || ctx.feedback.title || null }
    }

    if (!me.hasPriority) {
      return { ok: false, reason: 'unavailable', detail: first.label }
    }
    if (first.kind === 'option') {
      return { ok: false, reason: 'unavailable', detail: first.label }
    }
    if (first.kind === 'uuid' && ctx.playableIds && !ctx.playableIds.includes(first.uuid)) {
      return { ok: false, reason: 'unavailable', detail: first.label }
    }
    if (first.kind === 'pass' && first.requiresStack && Object.keys(ctx.game.stack ?? {}).length === 0) {
      return { ok: false, reason: 'unavailable', detail: first.label }
    }
  }

  return { ok: true }
}

function serializeCounters(counters: readonly { name: string; count: number }[] | undefined): string {
  if (!counters || counters.length === 0) return ''
  return [...counters]
    .sort((a, b) => a.name.localeCompare(b.name))
    .map((c) => `${c.name}:${c.count}`)
    .join(',')
}

/**
 * Produces a deterministic fingerprint of observable game-state progress
 * (life, mana pools, counters, zone counts/cards, stack, and permanent tap/status state)
 * while ignoring volatile timer/cycle counters.
 */
export function loopStateFingerprint(game: GameView | null | undefined): string | null {
  if (!game) return null
  const players = (game.players ?? []).map((p) => {
    const mp = p.manaPool
    const mana = mp
      ? [mp.white ?? 0, mp.blue ?? 0, mp.black ?? 0, mp.red ?? 0, mp.green ?? 0, mp.colorless ?? 0].join(':')
      : '0:0:0:0:0:0'
    const perms = Object.entries(p.battlefield ?? {})
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([id, perm]) => [
        id,
        perm.name ?? '',
        perm.tapped ? 1 : 0,
        perm.flipped ? 1 : 0,
        perm.transformed ? 1 : 0,
        perm.phasedIn === false ? 0 : 1,
        perm.damage ?? 0,
        perm.power ?? '',
        perm.toughness ?? '',
        perm.summoningSickness ? 1 : 0,
        serializeCounters(perm.counters),
        [...(perm.attachments ?? [])].sort().join(','),
      ])
    return {
      id: p.playerId,
      life: p.life,
      hasLeft: p.hasLeft ? 1 : 0,
      mana,
      counters: serializeCounters(p.counters),
      handCount: p.handCount,
      libraryCount: p.libraryCount,
      graveyard: Object.keys(p.graveyard ?? {}).sort(),
      exile: Object.keys(p.exile ?? {}).sort(),
      battlefield: perms,
    }
  })
  return JSON.stringify({
    players,
    myHand: Object.keys(game.myHand ?? {}).sort(),
    stack: Object.keys(game.stack ?? {}).sort(),
    exiles: [...(game.exiles ?? [])]
      .sort((a, b) => (a.id ?? '').localeCompare(b.id ?? ''))
      .map((ex) => [ex.id ?? '', Object.keys(ex.cards ?? {}).sort()]),
  })
}

export function hasLoopStateProgressed(baseline: string | null, current: string | null): boolean {
  return baseline !== null && current !== null && baseline !== current
}

export function findMatchingLoopOption(
  options: readonly FeedbackOption[],
  step: Extract<LoopStep, { kind: 'option' }>,
): FeedbackOption | null {
  const targetNorm = normalizeLoopOptionLabel(step.optionLabel)
  if (targetNorm) {
    const byLabel = options.find((opt) => normalizeLoopOptionLabel(opt.label) === targetNorm)
    if (byLabel) return byLabel
  }
  if (step.optionId) {
    const byId = options.find((opt) => opt.id === step.optionId)
    if (byId) return byId
  }
  return null
}

export function findOpponentPriorityName(
  game: GameView | null | undefined,
  waitingFor: string | null | undefined,
): string | null {
  if (!game) return null
  const players = game.players ?? []
  const me = players.find((p) => p.controlled)
  const oppWithPriority = players.find((p) => !p.controlled && p.hasPriority)
  if (oppWithPriority) return oppWithPriority.name

  const myNameLower = me?.name?.trim().toLowerCase() ?? ''
  const waiting = waitingFor?.trim()
  if (waiting && myNameLower && waiting.toLowerCase() !== myNameLower) {
    return waiting
  }

  const priorityName = game.priorityPlayerName?.trim()
  if (
    priorityName
    && !me?.hasPriority
    && myNameLower
    && priorityName.toLowerCase() !== myNameLower
    && players.some((p) => !p.controlled && p.name.trim().toLowerCase() === priorityName.toLowerCase())
  ) {
    return priorityName
  }

  return null
}

/**
 * Evaluates whether the running loop can safely execute its next step or must
 * pause/stop immediately (opponent priority, unexpected prompt, phase/turn change,
 * unavailable action, blocking modal, or game over).
 */
export function evaluateLoopSafety(loop: ActionLoopState, ctx: LoopSafetyContext): LoopEvaluation {
  const { gameId, game, feedback, playableIds, userRequest, rollbackVoteBlocking, gameEnd, waitingFor } = ctx
  const me = game?.players?.find((p) => p.controlled)

  if (!gameId || !game || !me || gameEnd != null) {
    return { kind: 'stop', reason: 'game_over', detail: null }
  }

  if (rollbackVoteBlocking || userRequest != null) {
    return { kind: 'stop', reason: 'prompt', detail: userRequest?.title ?? null }
  }

  if (loop.startTurn != null && (game.turn !== loop.startTurn || game.step !== loop.startStep)) {
    return { kind: 'stop', reason: 'turn_or_step_changed', detail: game.step ?? null }
  }

  const oppPriority = findOpponentPriorityName(game, waitingFor)
  if (oppPriority) {
    return { kind: 'stop', reason: 'opponent_priority', detail: oppPriority }
  }

  const step = loop.runSteps[loop.stepIndex]
  if (!step) {
    return { kind: 'stop', reason: 'unavailable', detail: null }
  }

  if (!loop.runSteps.some((s) => s.kind !== 'pass')) {
    return { kind: 'stop', reason: 'non_loopable', detail: 'pass_only' }
  }
  if (!step || !isValidLoopStep(step)) {
    return { kind: 'stop', reason: 'non_loopable', detail: step?.label ?? null }
  }

  if (feedback != null) {
    if (step.kind === 'option' && feedback.method === step.method && feedback.method === 'GAME_CHOOSE_ABILITY') {
      const matched = findMatchingLoopOption(feedback.options, step)
      if (matched) {
        return { kind: 'dispatch', action: { kind: 'option', option: matched, mode: feedback.mode } }
      }
    }
    return { kind: 'stop', reason: 'prompt', detail: feedback.message || feedback.title || null }
  }

  if (!me.hasPriority) {
    return { kind: 'wait' }
  }

  if (step.kind === 'option') {
    return { kind: 'stop', reason: 'unavailable', detail: step.label }
  }

  if (step.kind === 'uuid') {
    if (!playableIds.includes(step.uuid)) {
      return { kind: 'stop', reason: 'unavailable', detail: step.label }
    }
    return { kind: 'dispatch', action: { kind: 'uuid', uuid: step.uuid } }
  }

  if (step.requiresStack && Object.keys(game.stack ?? {}).length === 0) {
    return { kind: 'stop', reason: 'unavailable', detail: step.label }
  }
  return { kind: 'dispatch', action: { kind: 'pass' } }
}

export function describeLoopCardName(game: GameView | null | undefined, id: string): string {
  if (!game) return id
  for (const p of game.players ?? []) {
    const perm = p.battlefield?.[id]
    if (perm) return perm.displayName || perm.name || id
  }
  const handCard = game.myHand?.[id]
  if (handCard) return handCard.displayName || handCard.name || id
  for (const p of game.players ?? []) {
    for (const zone of [p.graveyard, p.exile, p.helperCards]) {
      const c = zone?.[id]
      if (c) return c.displayName || c.name || id
    }
  }
  for (const ex of game.exiles ?? []) {
    const c = ex.cards?.[id]
    if (c) return c.displayName || c.name || id
  }
  return id
}
