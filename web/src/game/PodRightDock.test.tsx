import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { cleanup, fireEvent, render } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import PodRightDock from './PodRightDock'
import StackZone from '../board/StackZone'
import { setState, initialState } from '../state/state'
import type { CardView } from '../net/types'

declare const process: { cwd(): string }

describe('PodRightDock', () => {
  afterEach(() => {
    document.documentElement.classList.remove('fx-off')
    setState({ ...initialState } as never)
    cleanup()
  })

  it('starts with Game Log collapsed and hides Stack when empty', () => {
    const { getByTestId, queryByTestId } = render(
      <PodRightDock
        stack={<StackZone stack={{}} />}
        stackCount={0}
        logOpen={false}
        onToggleLog={() => {}}
      />,
    )
    expect(getByTestId('pod-right-dock')).not.toBeNull()
    expect(getByTestId('pod-log-rail')).not.toBeNull()
    expect(getByTestId('pod-log-toggle').getAttribute('aria-expanded')).toBe('false')
    expect(queryByTestId('pod-stack-panel')).toBeNull()
    expect(queryByTestId('pod-log-panel')).toBeNull()
  })

  it('renders StackZone when stackCount > 0 and ActionFeed when logOpen is true', () => {
    setState({
      ...initialState,
      log: [{ id: 1, time: 1_700_000_000_000, text: 'Alice casts Sol Ring', from: 'game', channel: 'game' }],
    } as never)
    const stack: Record<string, CardView> = {
      's-1': { id: 's-1', name: 'Counterspell', cardTypes: ['INSTANT'], manaValue: 2 },
    }
    const onToggleLog = vi.fn()
    const { getByTestId, rerender, queryByTestId } = render(
      <PodRightDock
        stack={<StackZone stack={stack} canResolve onResolveClick={() => {}} />}
        stackCount={1}
        logOpen={true}
        onToggleLog={onToggleLog}
      />,
    )

    const stackPanel = getByTestId('pod-stack-panel')
    expect(stackPanel.textContent).toContain('Counterspell')
    expect(stackPanel.querySelector('[data-testid="stack-resolve-header-btn"]')).not.toBeNull()

    const logPanel = getByTestId('pod-log-panel')
    expect(logPanel.querySelector('.action-feed-container')).not.toBeNull()
    expect(logPanel.textContent).toContain('Sol Ring')
    expect(getByTestId('pod-log-toggle').getAttribute('aria-expanded')).toBe('true')

    fireEvent.click(getByTestId('pod-log-toggle'))
    expect(onToggleLog).toHaveBeenCalledTimes(1)

    // Stack disappears completely when empty
    rerender(
      <PodRightDock
        stack={<StackZone stack={{}} />}
        stackCount={0}
        logOpen={false}
        onToggleLog={onToggleLog}
      />,
    )
    expect(queryByTestId('pod-stack-panel')).toBeNull()
    expect(queryByTestId('pod-log-panel')).toBeNull()
  })

  it('enforces zero slide/fade animations and respects html.fx-off', () => {
    const css = readFileSync(join(process.cwd(), 'src/game/PodRightDock.css'), 'utf8')
    const stripped = css.replace(/\/\*[\s\S]*?\*\//g, '')
    for (const m of stripped.matchAll(/\banimation\s*:\s*([^;]+);/g)) {
      expect(m[1].trim()).toBe('none')
    }
    for (const m of stripped.matchAll(/\btransition\s*:\s*([^;]+);/g)) {
      expect(m[1].trim()).toBe('none')
    }
    expect(css).toContain('html.fx-off')

    document.documentElement.classList.add('fx-off')
    const stack: Record<string, CardView> = {
      's-1': { id: 's-1', name: 'Lightning Bolt', cardTypes: ['INSTANT'], manaValue: 1 },
    }
    const { getByTestId } = render(
      <PodRightDock
        stack={<StackZone stack={stack} />}
        stackCount={1}
        logOpen={true}
        onToggleLog={() => {}}
      />,
    )
    expect(getByTestId('pod-stack-panel')).not.toBeNull()
    expect(getByTestId('pod-log-panel')).not.toBeNull()
  })
})
