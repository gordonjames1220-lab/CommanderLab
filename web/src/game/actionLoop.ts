import type { CardView, GameEndInfo, GameView, PlayerView } from '../net/types'
import type { FeedbackOption, FeedbackPrompt } from './feedback'
import type { UserRequestView } from '../state/slices/game'

export const MAX_LOOP_HISTORY = 24
export const MAX_RECORDED_LOOP_STEPS = 16
export const MAX_LOOP_ITERATIONS = 10_000_000
export const LOOP_PRESET_COUNTS = [10, 50, 100, 500, 1000, 10000] as const
export const OPPONENT_HOLD_PRIORITY_TIMEOUT_MS = 4000

export const LOOPABLE_TARGET_METHODS = new Set([
  'GAME_TARGET',
  'GAME_SELECT_CARDS',
  'GAME_SELECT_TARGETS',
  'GAME_CHOOSE_CARDS',
  'GAME_SELECT_PLAYER',
  'GAME_TARGET_PLAYER',
])

export const LOOPABLE_OPTION_METHODS = new Set([
  'GAME_CHOOSE_ABILITY',
  'GAME_CHOOSE_CHOICE',
  'GAME_ASK',
  'GAME_CHOOSE_MODE',
  'GAME_CHOOSE_ONE',
  'GAME_CHOOSE_PILE',
  'GAME_CHOOSE_COLOR',
  'GAME_CHOOSE_STRING',
  'GAME_CHOOSE_BETWEEN',
])

export type LoopStep =
  | { kind: 'uuid'; uuid: string; label: string }
  | { kind: 'pass'; requiresStack?: boolean; label: string }
  | {
      kind: 'option'
      method: string
      optionId: string
      optionValue?: string
      optionIds?: string[]
      optionLabel: string
      promptKey?: string
      label: string
    }
  | {
      kind: 'target'
      method: string
      targetId: string
      targetIds?: string[]
      targetLabel: string
      promptKey?: string
      label: string
    }
  | { kind: 'finish_prompt'; method: string; promptKey?: string; label: string }

export type ActionLoopStatus = 'idle' | 'running' | 'completed' | 'stopped' | 'cancelled'

export type ActionLoopStopReason =
  | 'opponent_priority'
  | 'unexpected_stack'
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
  preExistingStackIds: string[]
  expectedStackSignatures: string[]
  maxCycleStackCount: number
  cycleLearned: boolean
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
  preExistingStackIds: [],
  expectedStackSignatures: [],
  maxCycleStackCount: 0,
  cycleLearned: false,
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

export type LoopDispatchAction =
  | { kind: 'uuid'; uuid: string }
  | { kind: 'pass' }
  | { kind: 'option'; option: FeedbackOption; options?: FeedbackOption[]; mode: FeedbackPrompt['mode'] }
  | { kind: 'target'; option: FeedbackOption; options?: FeedbackOption[] }
  | { kind: 'finish_prompt' }

export type LoopEvaluation =
  | { kind: 'dispatch'; action: LoopDispatchAction }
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

export function loopPromptSignature(
  prompt: Pick<FeedbackPrompt, 'message' | 'title' | 'sourceName'> | null | undefined,
): string {
  if (!prompt) return ''
  const msg = normalizeLoopOptionLabel(prompt.message || prompt.title || '')
  const src = normalizeLoopOptionLabel(prompt.sourceName || '')
  return src && msg ? `${src}|${msg}` : msg || src
}

export function stepSignature(step: LoopStep): string {
  switch (step.kind) {
    case 'uuid':
      return `u:${step.uuid}`
    case 'pass':
      return 'p'
    case 'option': {
      const ids = step.optionIds?.length ? step.optionIds.join(',') : step.optionId
      return `o:${step.method}:${ids}:${normalizeLoopOptionLabel(step.optionLabel)}:${step.promptKey ?? ''}`
    }
    case 'target': {
      const ids = step.targetIds?.length ? step.targetIds.join(',') : step.targetId
      return `t:${step.method}:${ids}:${step.promptKey ?? ''}`
    }
    case 'finish_prompt':
      return `f:${step.method}:${step.promptKey ?? ''}`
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
        (step.optionId.trim().length > 0 ||
          (step.optionValue ?? '').trim().length > 0 ||
          (step.optionIds?.length ?? 0) > 0 ||
          normalizeLoopOptionLabel(step.optionLabel).length > 0)
      )
    case 'target': {
      const ids = step.targetIds?.length ? step.targetIds : [step.targetId]
      return (
        typeof step.method === 'string' &&
        step.method.trim().length > 0 &&
        ids.length > 0 &&
        ids.every((id) => typeof id === 'string' && id.trim().length > 0)
      )
    }
    case 'finish_prompt':
      return typeof step.method === 'string' && step.method.trim().length > 0
    case 'pass':
      return true
  }
}

export function buildTargetLoopStep(
  game: GameView | null | undefined,
  prompt: FeedbackPrompt,
  targetIds: readonly string[],
): Extract<LoopStep, { kind: 'target' }> {
  const ids = targetIds.filter((id) => id.trim().length > 0)
  const names = ids.map((id) => describeLoopTargetName(game, prompt, id))
  const label = names.join(', ')
  return {
    kind: 'target',
    method: prompt.method,
    targetId: ids[0] ?? '',
    ...(ids.length > 1 ? { targetIds: [...ids] } : null),
    targetLabel: label,
    promptKey: loopPromptSignature(prompt),
    label,
  }
}

export function buildOptionLoopStep(
  prompt: FeedbackPrompt,
  options: readonly Pick<FeedbackOption, 'id' | 'label' | 'value'>[],
): Extract<LoopStep, { kind: 'option' }> {
  const first = options[0]
  const labels = options.map((o) => o.label).filter(Boolean)
  const label = labels.join(', ') || first?.value || first?.id || ''
  return {
    kind: 'option',
    method: prompt.method,
    optionId: first?.id ?? '',
    ...(first?.value ? { optionValue: first.value } : null),
    ...(options.length > 1 ? { optionIds: options.map((o) => o.value || o.id) } : null),
    optionLabel: label,
    promptKey: loopPromptSignature(prompt),
    label,
  }
}

export function buildFinishPromptLoopStep(
  prompt: FeedbackPrompt,
  label: string,
): Extract<LoopStep, { kind: 'finish_prompt' }> {
  return {
    kind: 'finish_prompt',
    method: prompt.method,
    promptKey: loopPromptSignature(prompt),
    label,
  }
}

type PromptStepMatch =
  | { ok: true; action: LoopDispatchAction }
  | { ok: false; reason: 'prompt' | 'unavailable'; detail: string | null }

function isSameLoopPrompt(stepPromptKey: string | undefined, feedback: FeedbackPrompt): boolean {
  if (!stepPromptKey) return true
  const currentKey = loopPromptSignature(feedback)
  if (!currentKey) return true
  return currentKey === stepPromptKey
}

function matchLoopPromptStep(
  step: LoopStep,
  feedback: FeedbackPrompt,
  game: GameView | null | undefined,
): PromptStepMatch {
  const unexpectedDetail = feedback.message || feedback.title || null
  if (step.kind === 'target') {
    const neededIds = step.targetIds?.length ? step.targetIds : [step.targetId]
    const maxAllowed = Math.max(feedback.max, 1)
    if (
      !LOOPABLE_TARGET_METHODS.has(feedback.method) ||
      feedback.method !== step.method ||
      neededIds.length > maxAllowed ||
      (feedback.min > 0 && neededIds.length < feedback.min)
    ) {
      return { ok: false, reason: 'prompt', detail: unexpectedDetail }
    }
    if (!isSameLoopPrompt(step.promptKey, feedback)) {
      return { ok: false, reason: 'prompt', detail: unexpectedDetail }
    }
    const matchedOptions = findMatchingLoopTargets(feedback.options, neededIds, game)
    if (!matchedOptions) {
      return { ok: false, reason: 'unavailable', detail: step.label }
    }
    return {
      ok: true,
      action: {
        kind: 'target',
        option: matchedOptions[0],
        ...(matchedOptions.length > 1 ? { options: matchedOptions } : null),
      },
    }
  }
  if (step.kind === 'option') {
    const neededCount = step.optionIds?.length ?? 1
    const maxAllowed = Math.max(feedback.max, 1)
    if (
      !LOOPABLE_OPTION_METHODS.has(feedback.method) ||
      feedback.method !== step.method ||
      neededCount > maxAllowed ||
      (feedback.min > 0 && neededCount < feedback.min)
    ) {
      return { ok: false, reason: 'prompt', detail: unexpectedDetail }
    }
    if (!isSameLoopPrompt(step.promptKey, feedback)) {
      return { ok: false, reason: 'prompt', detail: unexpectedDetail }
    }
    if (step.optionIds?.length) {
      const matched = findMatchingLoopTargets(feedback.options, step.optionIds, game)
      if (!matched) {
        return { ok: false, reason: 'unavailable', detail: step.label }
      }
      return {
        ok: true,
        action: { kind: 'option', option: matched[0], options: matched, mode: feedback.mode },
      }
    }
    const matched = findMatchingLoopOption(feedback.options, step, feedback.mode)
    if (!matched) {
      return { ok: false, reason: 'unavailable', detail: step.label }
    }
    return { ok: true, action: { kind: 'option', option: matched, mode: feedback.mode } }
  }
  if (step.kind === 'finish_prompt') {
    if (feedback.method !== step.method || feedback.required !== false || feedback.cancelable) {
      return { ok: false, reason: 'prompt', detail: unexpectedDetail }
    }
    if (!isSameLoopPrompt(step.promptKey, feedback)) {
      return { ok: false, reason: 'prompt', detail: unexpectedDetail }
    }
    return { ok: true, action: { kind: 'finish_prompt' } }
  }
  return { ok: false, reason: 'prompt', detail: unexpectedDetail }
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
      const matched = matchLoopPromptStep(first, ctx.feedback, ctx.game)
      if (matched.ok) return { ok: true }
      return { ok: false, reason: matched.reason, detail: matched.detail }
    }

    if (!me.hasPriority) {
      return { ok: false, reason: 'unavailable', detail: first.label }
    }
    if (first.kind === 'option' || first.kind === 'target' || first.kind === 'finish_prompt') {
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
  mode?: FeedbackPrompt['mode'],
): FeedbackOption | null {
  const targetNorm = normalizeLoopOptionLabel(step.optionLabel)
  if (targetNorm) {
    const byLabel = options.find((opt) => normalizeLoopOptionLabel(opt.label) === targetNorm)
    if (byLabel) return byLabel
  }
  if (step.optionValue) {
    const byValue = options.find((opt) => opt.value === step.optionValue)
    if (byValue) return byValue
  }
  if (step.optionId) {
    const byId = options.find((opt) => opt.id === step.optionId || opt.value === step.optionId)
    if (byId) return byId
  }
  if (options.length === 0 && mode === 'string') {
    const rawValue = step.optionValue || step.optionId || step.optionLabel
    if (rawValue) return { id: rawValue, label: step.optionLabel || rawValue, value: rawValue }
  }
  return null
}

export function findMatchingLoopTargets(
  options: readonly FeedbackOption[],
  targetIds: readonly string[],
  game?: GameView | null,
): FeedbackOption[] | null {
  const matched: FeedbackOption[] = []
  for (const id of targetIds) {
    const targetPlayer = game?.players?.find((p) => p.playerId === id)
    if (targetPlayer?.hasLeft) return null
    const found = options.find((opt) => opt.id === id || opt.value === id)
    if (!found) return null
    matched.push(found)
  }
  return matched
}

export function findMatchingLoopTarget(
  options: readonly FeedbackOption[],
  step: Extract<LoopStep, { kind: 'target' }>,
  game?: GameView | null,
): FeedbackOption | null {
  const res = findMatchingLoopTargets(options, [step.targetId], game)
  return res ? res[0] : null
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

export function stackEntryLoopSignature(card: CardView): string {
  const ctrl =
    card.controllerId
    || card.controllerName
    || card.sourceCard?.controllerId
    || card.sourceCard?.controllerName
    || ''
  const src = card.sourceCard?.displayName || card.sourceCard?.name || ''
  const name = card.displayName || card.name || ''
  const abilityType = card.abilityType || ''
  const objType = card.mageObjectType || ''
  const rules = (card.rules ?? [])
    .map((r) => normalizeLoopOptionLabel(r))
    .filter((r) => r.length > 0 && !/^target(?:\s+on\s+stack)?\s*:/.test(r))
    .join('|')
  return `${ctrl}|${src}|${name}|${abilityType}|${objType}|${rules}`
}

function isStackEntryControlledByMe(card: CardView, me: PlayerView): boolean | null {
  const ctrlId = card.controllerId ?? card.sourceCard?.controllerId
  if (ctrlId) return ctrlId === me.playerId
  const ctrlName = card.controllerName ?? card.sourceCard?.controllerName
  if (ctrlName) return Boolean(me.name) && ctrlName === me.name
  return null
}

/**
 * Observes local/unattributed stack entries during Iteration 1 so subsequent
 * iterations recognize the normal demonstrated stack cycle.
 */
export function observeCycleStack(
  loop: Pick<ActionLoopState, 'preExistingStackIds' | 'expectedStackSignatures' | 'maxCycleStackCount' | 'cycleLearned'>,
  game: GameView | null | undefined,
  me: PlayerView | null | undefined,
): { expectedStackSignatures: string[]; maxCycleStackCount: number } | null {
  if (!game || !me || loop.cycleLearned) return null
  const preSet = new Set(loop.preExistingStackIds)
  const newEntries = Object.entries(game.stack ?? {}).filter(([id]) => !preSet.has(id))
  if (newEntries.length === 0) return null

  const sigs = new Set(loop.expectedStackSignatures)
  let count = 0
  for (const [, card] of newEntries) {
    if (!card || isStackEntryControlledByMe(card, me) === false) continue
    sigs.add(stackEntryLoopSignature(card))
    count++
  }
  const nextSigs = Array.from(sigs)
  const nextMax = Math.max(loop.maxCycleStackCount, count)
  if (
    nextMax === loop.maxCycleStackCount
    && nextSigs.length === loop.expectedStackSignatures.length
  ) {
    return null
  }
  return { expectedStackSignatures: nextSigs, maxCycleStackCount: nextMax }
}

/**
 * Returns a description when an unexpected spell, trigger, or stack event appears
 * outside the demonstrated loop cycle (any opponent stack entry, any pre-existing
 * stack item leaving unexpectedly, or any new/extra stack entry after Iteration 1).
 */
export function detectUnexpectedStackEvent(
  loop: Pick<ActionLoopState, 'preExistingStackIds' | 'expectedStackSignatures' | 'maxCycleStackCount' | 'cycleLearned'>,
  game: GameView | null | undefined,
  me: PlayerView | null | undefined,
): string | null {
  if (!game || !me) return null
  const stack = game.stack ?? {}
  for (const prevId of loop.preExistingStackIds) {
    if (!(prevId in stack)) {
      return 'stack_changed'
    }
  }
  const preSet = new Set(loop.preExistingStackIds)
  const newEntries = Object.entries(stack).filter(([id]) => !preSet.has(id))
  if (newEntries.length === 0) return null

  for (const [id, card] of newEntries) {
    if (!card) continue
    const mine = isStackEntryControlledByMe(card, me)
    if (mine === false) {
      return card.displayName || card.name || id
    }
    if (mine === null && card.mageObjectType === 'SPELL' && !me.hasPriority) {
      return card.displayName || card.name || id
    }
  }

  if (loop.cycleLearned) {
    if (newEntries.length > loop.maxCycleStackCount) {
      const extra = newEntries[newEntries.length - 1]
      return extra?.[1]?.displayName || extra?.[1]?.name || extra?.[0] || 'stack'
    }
    for (const [id, card] of newEntries) {
      if (!card) continue
      const sig = stackEntryLoopSignature(card)
      if (!loop.expectedStackSignatures.includes(sig)) {
        return card.displayName || card.name || id
      }
    }
  }

  return null
}

/**
 * Evaluates whether the running loop can safely execute its next step or must
 * wait for routine priority passes / stop immediately (opponent stack event,
 * unexpected prompt, phase/turn change, unavailable action, blocking modal,
 * or game over).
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

  const unexpectedStack = detectUnexpectedStackEvent(loop, game, me)
  if (unexpectedStack !== null) {
    return { kind: 'stop', reason: 'unexpected_stack', detail: unexpectedStack }
  }

  const step = loop.runSteps[loop.stepIndex]
  if (!step) {
    return { kind: 'stop', reason: 'unavailable', detail: null }
  }

  if (!loop.runSteps.some((s) => s.kind !== 'pass')) {
    return { kind: 'stop', reason: 'non_loopable', detail: 'pass_only' }
  }
  if (!isValidLoopStep(step)) {
    return { kind: 'stop', reason: 'non_loopable', detail: step?.label ?? null }
  }

  if (feedback != null) {
    const matched = matchLoopPromptStep(step, feedback, game)
    if (matched.ok) {
      return { kind: 'dispatch', action: matched.action }
    }
    return { kind: 'stop', reason: matched.reason, detail: matched.detail }
  }

  if (!me.hasPriority || findOpponentPriorityName(game, waitingFor) !== null) {
    return { kind: 'wait' }
  }

  if (step.kind === 'option' || step.kind === 'target' || step.kind === 'finish_prompt') {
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

export function describeLoopTargetName(
  game: GameView | null | undefined,
  feedback: FeedbackPrompt | null | undefined,
  targetId: string,
): string {
  const player = game?.players?.find((p) => p.playerId === targetId)
  if (player?.name) return player.name
  const cardName = describeLoopCardName(game, targetId)
  if (cardName !== targetId) return cardName
  const opt = feedback?.options?.find((o) => o.id === targetId || o.value === targetId)
  if (opt?.label) return opt.label
  return targetId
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
