import { cleanup, fireEvent, render } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import PhaseBar from './PhaseBar'
import { getState, setHandHidden, setHandPopupOpen, setPodFocusedSeat } from '../state/store'
import { setLanguage } from '../i18n'

afterEach(() => {
  cleanup()
  setHandHidden(false)
  setHandPopupOpen(false)
  setPodFocusedSeat(null)
})

describe('PhaseBar wipe', () => {
  it('marks the active segment with phase-wipe when the step changes and clears it on animationend', () => {
    const { rerender, getByTestId } = render(<PhaseBar step="PRECOMBAT_MAIN" />)
    const m1 = getByTestId('phase-bar-step-PRECOMBAT_MAIN')
    expect(m1.classList.contains('phase-wipe')).toBe(false)

    rerender(<PhaseBar step="BEGIN_COMBAT" />)
    const bc = getByTestId('phase-bar-step-BEGIN_COMBAT')
    expect(bc.classList.contains('active')).toBe(true)
    expect(bc.classList.contains('phase-wipe')).toBe(true)

    fireEvent.animationEnd(bc)
    expect(bc.classList.contains('phase-wipe')).toBe(false)
  })

  it('does not re-arm the wipe when re-rendered with the same step', () => {
    const { rerender, getByTestId } = render(<PhaseBar step="PRECOMBAT_MAIN" />)
    rerender(<PhaseBar step="BEGIN_COMBAT" />)
    const bc = getByTestId('phase-bar-step-BEGIN_COMBAT')
    fireEvent.animationEnd(bc)

    rerender(<PhaseBar step="BEGIN_COMBAT" />)
    expect(bc.classList.contains('phase-wipe')).toBe(false)
  })

  it('renders hand visibility and local seat-focus toggles directly inside the main phase bar without calling browser fullscreen', () => {
    setLanguage('en')
    const requestFullscreen = vi.fn().mockResolvedValue(undefined)
    document.documentElement.requestFullscreen = requestFullscreen

    const { container, getByTestId, queryByTestId, rerender } = render(
      <PhaseBar step="PRECOMBAT_MAIN" showHandToggle podFocusSeatId="p1" />,
    )
    const bar = container.querySelector('.phase-bar')!
    const handBtn = getByTestId('hand-visibility-toggle')
    const focusBtn = getByTestId('seat-focus-toggle')
    expect(bar.contains(handBtn)).toBe(true)
    expect(bar.contains(focusBtn)).toBe(true)
    expect(handBtn.getAttribute('aria-pressed')).toBe('false')
    expect(handBtn.getAttribute('aria-label')).toBe('Hide hand')
    expect(focusBtn.getAttribute('aria-pressed')).toBe('false')
    expect(focusBtn.getAttribute('aria-label')).toBe('Focus this board')

    fireEvent.click(handBtn)
    expect(handBtn.getAttribute('aria-pressed')).toBe('true')
    expect(handBtn.getAttribute('aria-label')).toBe('Show hand')

    fireEvent.click(focusBtn)
    expect(requestFullscreen).not.toHaveBeenCalled()
    expect(getState().podFocusedSeatId).toBe('p1')
    expect(focusBtn.getAttribute('aria-pressed')).toBe('true')
    expect(focusBtn.getAttribute('aria-label')).toBe('4-Box Pod')

    fireEvent.click(focusBtn)
    expect(getState().podFocusedSeatId).toBeNull()
    expect(focusBtn.getAttribute('aria-pressed')).toBe('false')

    rerender(<PhaseBar step="PRECOMBAT_MAIN" showHandToggle={false} podFocusSeatId={null} />)
    expect(queryByTestId('hand-visibility-toggle')).toBeNull()
    expect(queryByTestId('seat-focus-toggle')).toBeNull()
    expect(container.querySelector('.phase-bar-actions')).toBeNull()
    setLanguage('es')
  })

  it('renders a hand popup toggle next to the Demonstrate Loop button and toggles handPopupOpen', () => {
    setLanguage('en')
    const { getByTestId, queryByTestId, rerender } = render(
      <PhaseBar step="PRECOMBAT_MAIN" showLoopToggle showHandPopupToggle />,
    )
    const loopBtn = getByTestId('loop-helper-toggle')
    const popupBtn = getByTestId('hand-popup-toggle')
    expect(loopBtn.nextElementSibling).toBe(popupBtn)
    expect(popupBtn.getAttribute('aria-pressed')).toBe('false')
    expect(popupBtn.getAttribute('aria-label')).toBe('Open hand popup')

    fireEvent.click(popupBtn)
    expect(getState().handPopupOpen).toBe(true)
    expect(popupBtn.getAttribute('aria-pressed')).toBe('true')
    expect(popupBtn.getAttribute('aria-label')).toBe('Close hand popup')

    fireEvent.click(popupBtn)
    expect(getState().handPopupOpen).toBe(false)

    rerender(<PhaseBar step="PRECOMBAT_MAIN" showLoopToggle={false} showHandPopupToggle={false} />)
    expect(queryByTestId('loop-helper-toggle')).toBeNull()
    expect(queryByTestId('hand-popup-toggle')).toBeNull()
    setLanguage('es')
  })
})
