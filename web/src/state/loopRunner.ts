import * as cmds from '../net/commands'
import { clearFeedback } from './actions'
import { getState, setState } from './state'
import { isRollbackVoteBlocking } from './rollbackVote'
import {
  clampLoopIterations,
  evaluateLoopSafety,
  hasLoopStateProgressed,
  INITIAL_ACTION_LOOP_STATE,
  loopStateFingerprint,
  MAX_LOOP_HISTORY,
  MAX_RECORDED_LOOP_STEPS,
  validateLoopSequence,
  type ActionLoopState,
  type ActionLoopStopReason,
  type LoopSafetyContext,
  type LoopStep,
} from '../game/actionLoop'

let runToken = 0
let loopTimer: ReturnType<typeof setTimeout> | null = null

const PROMPT_EVENT_METHODS = new Set([
  'GAME_ASK',
  'GAME_TARGET',
  'GAME_GET_AMOUNT',
  'GAME_GET_MULTI_AMOUNT',
  'GAME_CHOOSE_ABILITY',
  'GAME_CHOOSE_CHOICE',
  'GAME_CHOOSE_CARDS',
  'GAME_SELECT_CARDS',
  'GAME_SELECT_TARGETS',
  'GAME_CHOOSE_PILE',
  'GAME_CHOOSE_MODE',
  'GAME_CHOOSE_ONE',
  'GAME_SELECT_PLAYER',
  'GAME_TARGET_PLAYER',
  'GAME_CHOOSE_CARDS_ORDER',
  'GAME_PLAY_MANA',
  'GAME_PLAY_XMANA',
  'USER_REQUEST_DIALOG',
])

function clearScheduledTick(): void {
  if (loopTimer !== null) {
    clearTimeout(loopTimer)
    loopTimer = null
  }
}

function patchActionLoop(partial: Partial<ActionLoopState>): void {
  const prev = getState().actionLoop
  setState({ actionLoop: { ...prev, ...partial } })
}

function buildSafetyContext(s = getState()): LoopSafetyContext {
  return {
    gameId: s.gameId,
    game: s.game,
    feedback: s.feedback,
    playableIds: s.playableIds,
    userRequest: s.userRequest,
    rollbackVoteBlocking: isRollbackVoteBlocking(s.rollbackVote),
    gameEnd: s.gameEnd,
    waitingFor: s.waitingFor,
  }
}

function stopActionLoop(reason: ActionLoopStopReason, detail: string | null = null): void {
  runToken++
  clearScheduledTick()
  const status = reason === 'cancelled' ? 'cancelled' : 'stopped'
  patchActionLoop({
    status,
    stopReason: reason === 'cancelled' ? null : reason,
    stopDetail: reason === 'cancelled' ? null : detail,
    awaitingServer: false,
    iterationBaseline: null,
  })
}

function scheduleLoopTick(token: number): void {
  clearScheduledTick()
  loopTimer = setTimeout(() => {
    loopTimer = null
    void dispatchNextLoopStep(token)
  }, 0)
}

async function dispatchNextLoopStep(token: number): Promise<void> {
  if (token !== runToken) return
  const s = getState()
  const loop = s.actionLoop
  if (loop.status !== 'running' || loop.awaitingServer) return

  if (loop.stepIndex === 0 && loop.iterationBaseline !== null) {
    if (!hasLoopStateProgressed(loop.iterationBaseline, loopStateFingerprint(s.game))) {
      patchActionLoop({ completedIterations: Math.max(0, loop.completedIterations - 1) })
      stopActionLoop('no_progress', null)
      return
    }
    patchActionLoop({ iterationBaseline: null })
  }

  if (loop.completedIterations >= loop.targetIterations) {
    runToken++
    clearScheduledTick()
    patchActionLoop({ status: 'completed', awaitingServer: false, stopReason: null, stopDetail: null, iterationBaseline: null })
    return
  }

  const safety = evaluateLoopSafety(loop, buildSafetyContext(s))

  if (safety.kind === 'wait') return
  if (safety.kind === 'stop') {
    stopActionLoop(safety.reason, safety.detail)
    return
  }

  const gameId = s.gameId!
  const prevCompleted = loop.completedIterations
  const nextIdx = loop.stepIndex + 1
  const finishedIter = nextIdx >= loop.runSteps.length
  const nextCompleted = finishedIter ? prevCompleted + 1 : prevCompleted
  const wrappedIdx = finishedIter ? 0 : nextIdx
  const baseline = loop.stepIndex === 0 ? loopStateFingerprint(s.game) : loop.iterationBaseline

  patchActionLoop({
    awaitingServer: true,
    stepIndex: wrappedIdx,
    completedIterations: nextCompleted,
    iterationBaseline: baseline,
  })

  const { action } = safety
  const answeredFeedback = s.feedback
  let result: { ok: boolean; error?: string }
  try {
    if (action.kind === 'uuid') {
      result = await cmds.sendPlayerUUID(action.uuid, gameId)
    } else if (action.kind === 'pass') {
      result = await cmds.sendPlayerBoolean(false, gameId)
    } else if (action.kind === 'target') {
      result = await cmds.sendPlayerUUID(action.option.value || action.option.id, gameId)
    } else if (action.mode === 'boolean') {
      result = await cmds.sendPlayerBoolean(action.option.value === 'true', gameId)
    } else if (action.mode === 'string') {
      result = await cmds.sendPlayerString(action.option.value, gameId)
    } else {
      result = await cmds.sendPlayerUUID(action.option.id, gameId)
    }
  } catch (err) {
    if (token !== runToken) return
    patchActionLoop({ completedIterations: prevCompleted })
    stopActionLoop('error', err instanceof Error ? err.message : null)
    return
  }

  if (token !== runToken) return
  const after = getState().actionLoop
  if (after.status !== 'running') return

  if (!result.ok) {
    patchActionLoop({ completedIterations: prevCompleted })
    stopActionLoop('error', result.error ?? null)
    return
  }

  if ((action.kind === 'option' || action.kind === 'target') && answeredFeedback && getState().feedback === answeredFeedback) {
    clearFeedback()
  }
}

export function setLoopPanelOpen(open: boolean): void {
  patchActionLoop({ panelOpen: open })
}

export function dismissLoopStopNotice(): void {
  const loop = getState().actionLoop
  if (loop.status === 'stopped' || loop.status === 'completed' || loop.status === 'cancelled') {
    patchActionLoop({ status: 'idle', stopReason: null, stopDetail: null })
  }
}

export function toggleLoopRecording(): void {
  const s = getState()
  const loop = s.actionLoop
  if (loop.status === 'running') return
  const nextRecording = !loop.recording
  patchActionLoop({
    recording: nextRecording,
    ...(nextRecording
      ? {
          recordedSteps: [],
          recentGameId: s.gameId,
          recentTurn: s.game?.turn ?? null,
          status: 'idle',
          stopReason: null,
          stopDetail: null,
        }
      : null),
  })
}

export function setRecordedLoopSteps(steps: LoopStep[]): void {
  if (getState().actionLoop.status === 'running') return
  patchActionLoop({
    recordedSteps: steps.slice(0, MAX_RECORDED_LOOP_STEPS),
    recording: false,
    status: 'idle',
    stopReason: null,
    stopDetail: null,
    iterationBaseline: null,
  })
}

export function clearRecordedLoop(): void {
  if (getState().actionLoop.status === 'running') return
  patchActionLoop({
    recording: false,
    recordedSteps: [],
    status: 'idle',
    stopReason: null,
    stopDetail: null,
  })
}

export function recordLoopAction(step: LoopStep): void {
  const s = getState()
  const loop = s.actionLoop
  if (loop.status === 'running') return

  const curGameId = s.gameId
  const curTurn = s.game?.turn ?? null
  const resetContext = curGameId !== loop.recentGameId || curTurn !== loop.recentTurn
  const baseRecent = resetContext ? [] : loop.recentActions
  const baseRecorded = resetContext && !loop.recording ? [] : loop.recordedSteps

  patchActionLoop({
    recentGameId: curGameId,
    recentTurn: curTurn,
    recentActions: [...baseRecent, step].slice(-MAX_LOOP_HISTORY),
    ...(loop.recording
      ? { recordedSteps: [...baseRecorded, step].slice(0, MAX_RECORDED_LOOP_STEPS) }
      : resetContext
        ? { recordedSteps: [] }
        : null),
  })
}

export function startActionLoop(steps: readonly LoopStep[], iterations: number): void {
  const s = getState()
  const me = s.game?.players?.find((p) => p.controlled)
  if (!s.gameId || !s.game || !me) return

  runToken++
  const token = runToken
  clearScheduledTick()

  const clamped = clampLoopIterations(iterations)
  const validation = validateLoopSequence(steps, buildSafetyContext(s))
  if (!validation.ok) {
    patchActionLoop({
      recording: false,
      status: 'stopped',
      runSteps: [...steps],
      targetIterations: clamped,
      completedIterations: 0,
      stepIndex: 0,
      startTurn: s.game.turn,
      startStep: s.game.step ?? null,
      stopReason: validation.reason,
      stopDetail: validation.detail,
      awaitingServer: false,
      iterationBaseline: null,
      panelOpen: false,
    })
    return
  }

  patchActionLoop({
    recording: false,
    recordedSteps: [...steps],
    status: 'running',
    runSteps: [...steps],
    targetIterations: clamped,
    completedIterations: 0,
    stepIndex: 0,
    startTurn: s.game.turn,
    startStep: s.game.step ?? null,
    stopReason: null,
    stopDetail: null,
    awaitingServer: false,
    iterationBaseline: null,
    panelOpen: false,
  })

  scheduleLoopTick(token)
}

export function cancelActionLoop(): void {
  const loop = getState().actionLoop
  if (loop.status === 'running') {
    stopActionLoop('cancelled')
  }
}

export function resetActionLoop(): void {
  runToken++
  clearScheduledTick()
  setState({ actionLoop: INITIAL_ACTION_LOOP_STATE })
}

export function onLoopServerEvent(
  eventType: 'event' | 'error' | 'disconnected',
  method?: string,
  detail?: string,
): void {
  const s = getState()
  const loop = s.actionLoop

  if (eventType === 'disconnected') {
    if (loop.status === 'running') stopActionLoop('game_over')
    else if (loop.recentActions.length > 0 || loop.recordedSteps.length > 0) resetActionLoop()
    return
  }

  if (eventType === 'error') {
    if (loop.status === 'running') stopActionLoop('error', detail ?? s.error ?? null)
    return
  }

  if (method === 'GAME_INIT' || method === 'START_GAME') {
    resetActionLoop()
    return
  }

  if (method === 'GAME_OVER' || method === 'END_GAME_INFO') {
    if (loop.status === 'running') stopActionLoop('game_over')
    return
  }

  if (method === 'GAME_ERROR') {
    if (loop.status === 'running') stopActionLoop('error', detail ?? s.error ?? null)
    return
  }

  if (loop.status !== 'running') return

  if (loop.completedIterations >= loop.targetIterations) {
    if (method === 'GAME_SELECT') {
      const ctx = buildSafetyContext(s)
      const safety = evaluateLoopSafety({ ...loop, stepIndex: 0 }, ctx)
      if (safety.kind === 'stop' && (safety.reason === 'opponent_priority' || safety.reason === 'prompt' || safety.reason === 'game_over')) {
        stopActionLoop(safety.reason, safety.detail)
        return
      }
      if (loop.stepIndex === 0 && loop.iterationBaseline !== null && !hasLoopStateProgressed(loop.iterationBaseline, loopStateFingerprint(s.game))) {
        patchActionLoop({ completedIterations: Math.max(0, loop.completedIterations - 1) })
        stopActionLoop('no_progress', null)
        return
      }
      runToken++
      clearScheduledTick()
      patchActionLoop({ status: 'completed', awaitingServer: false, stopReason: null, stopDetail: null, iterationBaseline: null })
      return
    }
  }

  const safety = evaluateLoopSafety(loop, buildSafetyContext(s))

  if (safety.kind === 'stop') {
    stopActionLoop(safety.reason, safety.detail)
    return
  }

  const promptOpened = s.feedback != null || (method != null && PROMPT_EVENT_METHODS.has(method))
  if (method === 'GAME_SELECT' || promptOpened) {
    let nextBaseline = loop.iterationBaseline
    if (method === 'GAME_SELECT' && loop.stepIndex === 0 && loop.iterationBaseline !== null) {
      if (!hasLoopStateProgressed(loop.iterationBaseline, loopStateFingerprint(s.game))) {
        patchActionLoop({ completedIterations: Math.max(0, loop.completedIterations - 1) })
        stopActionLoop('no_progress', null)
        return
      }
      nextBaseline = null
    }
    if (loop.awaitingServer || nextBaseline !== loop.iterationBaseline) {
      patchActionLoop({ awaitingServer: false, iterationBaseline: nextBaseline })
    }
    if (safety.kind === 'dispatch') {
      scheduleLoopTick(runToken)
    }
  }
}
