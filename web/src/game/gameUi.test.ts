import { describe, expect, it } from 'vitest'
import { DEFAULT_GAME_UI, normalizeGameUi } from './gameUi'
import { DEFAULT_APPEARANCE, loadAppearanceSettings } from '../state/persistence'

describe('gameUi', () => {
  it('defaults to the classic interface (so 3-4 player games use PodBoard) and keeps an explicit choice of v2', () => {
    expect(DEFAULT_GAME_UI).toBe('v1')
    expect(normalizeGameUi(undefined)).toBe('v1')
    expect(normalizeGameUi('v3')).toBe('v1')
    expect(normalizeGameUi(true)).toBe('v1')
    expect(normalizeGameUi('v1')).toBe('v1')
    expect(normalizeGameUi('v2')).toBe('v2')
  })

  it('is part of the persisted appearance defaults', () => {
    expect(DEFAULT_APPEARANCE.gameUi).toBe('v1')
    expect(loadAppearanceSettings().gameUi).toBe('v1')
  })
})
