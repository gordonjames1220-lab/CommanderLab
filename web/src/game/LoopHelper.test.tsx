import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act } from 'react'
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

  it('auto-detects a repeated loop and surfaces stop notices when opponent receives priority', () => {
    const stepA = { kind: 'uuid' as const, uuid: DRUID_ID, label: 'Devoted Druid' }
    const stepB = { kind: 'pass' as const, requiresStack: true, label: 'Pass' }
    recordLoopAction(stepA)
    recordLoopAction(stepB)
    recordLoopAction(stepA)
    recordLoopAction(stepB)

    const { getByTestId } = render(
      <>
        <PhaseBar step="PRECOMBAT_MAIN" showLoopToggle />
        <LoopHelper />
      </>,
    )

    expect(getByTestId('loop-helper-toggle').classList.contains('has-loop-ready')).toBe(true)
    fireEvent.click(getByTestId('loop-helper-toggle'))
    expect(getByTestId('loop-seq-source').textContent).toMatch(/Detected loop/i)

    fireEvent.click(getByTestId('loop-preset-166'))
    fireEvent.click(getByTestId('loop-start-btn'))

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

    const notice = getByTestId('loop-stop-notice')
    expect(notice.getAttribute('data-stop-reason')).toBe('opponent_priority')
    expect(notice.textContent).toContain('Bob')
  })
})
