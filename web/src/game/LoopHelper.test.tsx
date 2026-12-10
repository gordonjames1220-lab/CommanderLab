import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, useState } from 'react'
import { cleanup, fireEvent, render } from '@testing-library/react'
import PhaseBar from './PhaseBar'
import LoopHelper from './LoopHelper'
import { setLanguage } from '../i18n'
import * as cmds from '../net/commands'
import {
  cancelActionLoop,
  getState,
  handleMessage,
  recordLoopAction,
  resetActionLoop,
  setState,
} from '../state/store'
import { makeGameView, makePermanent, makePlayer } from '../__fixtures__/gameViews'
import { OPPONENT_HOLD_PRIORITY_TIMEOUT_MS } from './actionLoop'

const DRUID_ID = 'd0010000-0000-0000-0000-000000000001'
const GAME_ID = 'game-ui-loop'

function setupDruidBoard() {
  const druid = makePermanent({ id: DRUID_ID, controllerId: 'me-1', name: 'Devoted Druid' })
  setState({
    phase: 'game',
    gameId: GAME_ID,
    playableIds: [DRUID_ID],
    feedback: null,
    gameEnd: null,
    game: makeGameView({
      myPlayerId: 'me-1',
      turn: 4,
      phase: 'PRECOMBAT_MAIN',
      step: 'PRECOMBAT_MAIN',
      activePlayerId: 'me-1',
      activePlayerName: 'Alice',
      priorityPlayerName: 'Alice',
      players: [
        makePlayer({
          playerId: 'me-1',
          name: 'Alice',
          controlled: true,
          isActive: true,
          hasPriority: true,
          battlefield: { [DRUID_ID]: druid },
        }),
        makePlayer({
          playerId: 'opp-1',
          name: 'Bob',
          controlled: false,
          hasPriority: false,
          battlefield: {},
        }),
      ],
    }),
  })
}

describe('LoopHelper & PhaseBar toggle', () => {
  beforeEach(() => {
    setLanguage('en')
    resetActionLoop()
    setupDruidBoard()
  })

  afterEach(() => {
    cleanup()
    cancelActionLoop()
    resetActionLoop()
    vi.restoreAllMocks()
    setLanguage('es')
  })

  it('allows opening from PhaseBar, recording a loop, setting count 166, starting and cancelling', async () => {
    vi.spyOn(cmds, 'sendPlayerUUID').mockResolvedValue({ type: 'result', action: 'sendPlayerUUID', ok: true })
    const { getByTestId, queryByTestId } = render(
      <>
        <PhaseBar step="PRECOMBAT_MAIN" showHandToggle showLoopToggle />
        <LoopHelper />
      </>,
    )

    fireEvent.click(getByTestId('loop-helper-toggle'))
    expect(getByTestId('loop-helper-panel')).not.toBeNull()

    fireEvent.click(getByTestId('loop-record-toggle'))
    expect(getState().actionLoop.recording).toBe(true)

    act(() => {
      recordLoopAction({ kind: 'uuid', uuid: DRUID_ID, label: 'Devoted Druid' })
      recordLoopAction({ kind: 'pass', requiresStack: true, label: 'Pass' })
    })

    fireEvent.click(getByTestId('loop-record-toggle'))
    expect(getState().actionLoop.recording).toBe(false)
    expect(getByTestId('loop-seq-steps').textContent).toContain('Devoted Druid')

    const countInput = getByTestId('loop-count-input') as HTMLInputElement
    fireEvent.change(countInput, { target: { value: '166' } })
    expect(countInput.value).toBe('166')

    const startBtn = getByTestId('loop-start-btn') as HTMLButtonElement
    expect(startBtn.disabled).toBe(false)
    fireEvent.click(startBtn)

    expect(queryByTestId('loop-helper-panel')).toBeNull()
    expect(getByTestId('loop-running-banner').textContent).toContain('0 / 166')

    fireEvent.click(getByTestId('loop-cancel-btn'))
    expect(getState().actionLoop.status).toBe('cancelled')
    expect(queryByTestId('loop-running-banner')).toBeNull()
  })

  it('offers 10x..10,000x presets and clamps custom counts at 10,000,000 while keeping opponent safety stops', () => {
    vi.useFakeTimers()
    try {
      const stepA = { kind: 'uuid' as const, uuid: DRUID_ID, label: 'Devoted Druid' }
      const stepB = { kind: 'pass' as const, requiresStack: true, label: 'Pass' }
      recordLoopAction(stepA)
      recordLoopAction(stepB)
      recordLoopAction(stepA)
      recordLoopAction(stepB)

      const { getByTestId, queryByTestId } = render(
        <>
          <PhaseBar step="PRECOMBAT_MAIN" showLoopToggle />
          <LoopHelper />
        </>,
      )

      expect(getByTestId('loop-helper-toggle').classList.contains('has-loop-ready')).toBe(true)
      fireEvent.click(getByTestId('loop-helper-toggle'))
      expect(getByTestId('loop-seq-source').textContent).toMatch(/Detected loop/i)

      for (const preset of [10, 50, 100, 500, 1000, 10000] as const) {
        expect(getByTestId(`loop-preset-${preset}`)).toBeTruthy()
      }

      fireEvent.click(getByTestId('loop-preset-10000'))
      const countInput = getByTestId('loop-count-input') as HTMLInputElement
      expect(countInput.value).toBe('10000')
      expect(countInput.max).toBe('10000000')
      expect(getByTestId('loop-start-btn').textContent).toContain('10,000×')

      fireEvent.change(countInput, { target: { value: '12345678' } })
      expect(getByTestId('loop-start-btn').textContent).toContain('10,000,000×')
      fireEvent.blur(countInput)
      expect(countInput.value).toBe('10000000')

      fireEvent.click(getByTestId('loop-start-btn'))
      expect(getState().actionLoop.targetIterations).toBe(10_000_000)

      act(() => {
        handleMessage({
          type: 'event',
          method: 'GAME_UPDATE',
          objectId: GAME_ID,
          messageId: 10,
          data: {
            gameView: makeGameView({
              myPlayerId: 'me-1',
              turn: 4,
              phase: 'PRECOMBAT_MAIN',
              step: 'PRECOMBAT_MAIN',
              players: [
                makePlayer({ playerId: 'me-1', name: 'Alice', controlled: true, hasPriority: false }),
                makePlayer({ playerId: 'opp-1', name: 'Bob', controlled: false, hasPriority: true }),
              ],
            }),
          },
        })
      })

      // Routine priority pass does not prematurely stop the loop
      expect(getState().actionLoop.status).toBe('running')
      expect(queryByTestId('loop-stop-notice')).toBeNull()

      // Holding priority past timeout stops cleanly with opponent_priority
      act(() => {
        vi.advanceTimersByTime(OPPONENT_HOLD_PRIORITY_TIMEOUT_MS)
      })

      const notice = getByTestId('loop-stop-notice')
      expect(notice.getAttribute('data-stop-reason')).toBe('opponent_priority')
      expect(notice.textContent).toContain('Bob')
    } finally {
      vi.useRealTimers()
    }
  })

  it('disables starting pass-only non-loopable sequences and shows no_progress stop reason', () => {
    const passOnly = { kind: 'pass' as const, requiresStack: false, label: 'Pass' }
    recordLoopAction(passOnly)

    const { getByTestId } = render(
      <>
        <PhaseBar step="PRECOMBAT_MAIN" showLoopToggle />
        <LoopHelper />
      </>,
    )

    fireEvent.click(getByTestId('loop-helper-toggle'))
    fireEvent.click(getByTestId('loop-record-toggle'))
    act(() => {
      recordLoopAction(passOnly)
    })
    fireEvent.click(getByTestId('loop-record-toggle'))

    expect((getByTestId('loop-start-btn') as HTMLButtonElement).disabled).toBe(true)
    expect(getByTestId('loop-invalid-hint').textContent).toContain('non-pass')

    act(() => {
      const prev = getState().actionLoop
      setState({
        actionLoop: {
          ...prev,
          status: 'stopped',
          stopReason: 'no_progress',
          completedIterations: 1,
          targetIterations: 50,
          panelOpen: false,
        },
      })
    })

    const stalledNotice = getByTestId('loop-stop-notice')
    expect(stalledNotice.getAttribute('data-stop-reason')).toBe('no_progress')
    expect(stalledNotice.textContent).toContain('no game state progress')
  })

  it('collapses loop panel during recording and renders compact Stop Recording directly over the turn counter until stopped', () => {
    function Harness() {
      const [turnAnchor, setTurnAnchor] = useState<HTMLElement | null>(null)
      return (
        <>
          <div className="game-state">
            <span className="game-turn-slot" data-testid="game-turn-slot" ref={setTurnAnchor}>
              <span className="game-turn">Turn 4</span>
            </span>
          </div>
          <PhaseBar step="PRECOMBAT_MAIN" showLoopToggle />
          <LoopHelper turnAnchor={turnAnchor} />
        </>
      )
    }

    const { getByTestId, queryByTestId } = render(<Harness />)
    fireEvent.click(getByTestId('loop-helper-toggle'))
    expect(getByTestId('loop-helper-panel')).not.toBeNull()

    // Clicking Record closes/hides the modal away from the battlefield and places compact Stop Recording inside the turn slot
    fireEvent.click(getByTestId('loop-record-toggle'))
    expect(getState().actionLoop.recording).toBe(true)
    expect(queryByTestId('loop-helper-panel')).toBeNull()
    const turnSlot = getByTestId('game-turn-slot')
    const stopBtn = getByTestId('loop-record-toggle')
    expect(turnSlot.contains(stopBtn)).toBe(true)
    expect(stopBtn.classList.contains('loop-recording-turn-chip')).toBe(true)

    act(() => {
      recordLoopAction({ kind: 'uuid', uuid: DRUID_ID, label: 'Devoted Druid' })
    })

    // Stopping recording closes the overlay chip over the turn counter and reopens the panel with recorded actions
    fireEvent.click(stopBtn)
    expect(getState().actionLoop.recording).toBe(false)
    expect(getByTestId('loop-helper-panel')).not.toBeNull()
    expect(getByTestId('loop-seq-steps').textContent).toContain('Devoted Druid')
  })
})
