import { afterEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, renderHook } from '@testing-library/react'
import * as cmds from '../net/commands'
import { useFeedbackForm } from './useFeedbackForm'
import { useTargetPick } from './useTargetPick'
import { resetActionLoop, toggleLoopRecording } from '../state/store'
import { getState, setState } from '../state/state'
import type { FeedbackPrompt } from './feedback'

let resolveSend: ((r: { ok: boolean }) => void) | null = null

vi.mock('../net/commands', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../net/commands')>()),
  sendPlayerBoolean: vi.fn(() => new Promise((resolve) => { resolveSend = resolve })),
  sendPlayerInteger: vi.fn(async () => ({ ok: true })),
  sendPlayerUUID: vi.fn(async () => ({ ok: true })),
}))

const prompt = (message: string): FeedbackPrompt =>
  ({ method: 'GAME_ASK', gameId: 'g1', mode: 'boolean', message, options: [{ id: 'no', label: 'No', value: 'false' }], min: 0, max: 1 } as unknown as FeedbackPrompt)

describe('useFeedbackForm', () => {
  afterEach(() => {
    cleanup()
    setState({ feedback: null })
    resolveSend = null
  })

  it('PRM-9: clears the answered prompt once the server acknowledges it', async () => {
    const first = prompt('first?')
    setState({ feedback: first })
    const { result } = renderHook(() => useFeedbackForm())
    act(() => result.current.selectOption(first.options[0]))
    await act(async () => resolveSend?.({ ok: true }))
    expect(getState().feedback).toBeNull()
  })

  it('PRM-9: keeps a newer prompt that arrived before the acknowledgement', async () => {
    const first = prompt('first?')
    setState({ feedback: first })
    const { result } = renderHook(() => useFeedbackForm())
    act(() => result.current.selectOption(first.options[0]))
    const next = prompt('next?')
    act(() => setState({ feedback: next }))
    await act(async () => resolveSend?.({ ok: true }))
    expect(getState().feedback).toBe(next)
  })
  it('does not send an amount outside the prompt range', () => {
    const amount = { ...prompt('how many?'), method: 'GAME_GET_AMOUNT', mode: 'integer', min: 0, max: 5, options: [] } as unknown as FeedbackPrompt
    setState({ feedback: amount })
    const { result } = renderHook(() => useFeedbackForm())
    act(() => result.current.setAmount(7))
    act(() => result.current.confirmAmount())
    act(() => result.current.setAmount(Number.NaN))
    act(() => result.current.confirmAmount())
    expect(cmds.sendPlayerInteger).not.toHaveBeenCalled()
    expect(getState().feedback).toBe(amount)
  })

  it('does not clear a multi-select prompt when confirmed with nothing selected', async () => {
    const multi = { ...prompt('pick?'), method: 'GAME_SELECT_CARDS', mode: 'uuid', max: 2, options: [{ id: 'a', label: 'A', value: 'a' }] } as unknown as FeedbackPrompt
    setState({ feedback: multi })
    const { result } = renderHook(() => useFeedbackForm())
    act(() => result.current.confirmSelected())
    await act(async () => {})
    expect(cmds.sendPlayerUUID).not.toHaveBeenCalled()
    expect(getState().feedback).toBe(multi)
  })

  it('records GAME_TARGET and modal GAME_ASK selections into the active loop sequence', async () => {
    resetActionLoop()
    toggleLoopRecording()

    const targetPrompt = {
      method: 'GAME_TARGET',
      gameId: 'g1',
      title: 'Choose target',
      message: 'Select damage target',
      mode: 'uuid',
      options: [{ id: 'opp-1', label: 'Bob', value: 'opp-1' }],
      min: 1,
      max: 1,
    } as FeedbackPrompt
    setState({ feedback: targetPrompt })
    const pickHook = renderHook(() => useTargetPick('g1', vi.fn()))
    await act(async () => {
      await pickHook.result.current('opp-1')
    })

    const askPrompt = prompt('Put a +1/+1 counter?')
    setState({ feedback: askPrompt })
    const formHook = renderHook(() => useFeedbackForm())
    act(() => formHook.result.current.selectOption(askPrompt.options[0]))
    await act(async () => resolveSend?.({ ok: true }))

    const steps = getState().actionLoop.recordedSteps
    expect(steps.some((s) => s.kind === 'target' && s.targetId === 'opp-1')).toBe(true)
    expect(steps.some((s) => s.kind === 'option' && s.method === 'GAME_ASK' && s.optionId === 'no')).toBe(true)
    toggleLoopRecording()
    resetActionLoop()
  })

  it('records multi-target selections via confirmSelected, sequential max>1 useTargetPick, and optional finish', async () => {
    resetActionLoop()
    toggleLoopRecording()

    const multiTargetPrompt = {
      method: 'GAME_TARGET',
      gameId: 'g1',
      title: 'Choose targets',
      message: 'Choose two target creatures',
      mode: 'uuid',
      options: [
        { id: 'c1', label: 'Bear', value: 'c1' },
        { id: 'c2', label: 'Elf', value: 'c2' },
      ],
      min: 2,
      max: 2,
    } as FeedbackPrompt
    setState({ feedback: multiTargetPrompt })

    // Multi-select confirm
    const formHook = renderHook(() => useFeedbackForm())
    act(() => {
      formHook.result.current.selectOption(multiTargetPrompt.options[0])
      formHook.result.current.selectOption(multiTargetPrompt.options[1])
    })
    await act(async () => {
      formHook.result.current.confirmSelected()
    })

    // Sequential board target pick (max > 1) + finish optional target
    const seqPrompt = {
      ...multiTargetPrompt,
      message: 'Up to two target creatures',
      min: 0,
      max: 2,
      required: false,
      cancelable: false,
    } as FeedbackPrompt
    setState({ feedback: seqPrompt })
    const pickHook = renderHook(() => useTargetPick('g1', vi.fn()))
    await act(async () => {
      await pickHook.result.current('c1')
    })

    setState({ feedback: seqPrompt })
    const finishHook = renderHook(() => useFeedbackForm())
    act(() => finishHook.result.current.finishOptionalTarget())
    await act(async () => resolveSend?.({ ok: true }))

    const steps = getState().actionLoop.recordedSteps
    expect(steps.some((s) => s.kind === 'target' && s.targetIds?.join(',') === 'c1,c2')).toBe(true)
    expect(steps.some((s) => s.kind === 'target' && s.targetId === 'c1' && !s.targetIds)).toBe(true)
    expect(steps.some((s) => s.kind === 'finish_prompt' && s.method === 'GAME_TARGET')).toBe(true)

    toggleLoopRecording()
    resetActionLoop()
  })
})
