import { describe, expect, it } from 'vitest'
import type { PermanentView } from '../net/types'
import { bandFill, bandShares, isManaRock, permanentKind, BAND_FR_EMPTY, BAND_FR_FULL } from './bandWeights'

function perm(types: string[], over: Partial<PermanentView> = {}): PermanentView {
  return { name: 'X', manaValue: 0, cardTypes: types, ...over } as PermanentView
}

describe('bandFill', () => {
  it('marks lands and other permanents as the permanents band and creatures as the creatures band', () => {
    expect(bandFill({ a: perm(['LAND']) }, false)).toEqual({ creatures: false, permanents: true })
    expect(bandFill({ a: perm(['CREATURE']) }, false)).toEqual({ creatures: true, permanents: false })
    expect(bandFill({ a: perm(['ARTIFACT']) }, false)).toEqual({ creatures: false, permanents: true })
    expect(bandFill({ a: perm(['LAND']), b: perm(['CREATURE']) }, false)).toEqual({ creatures: true, permanents: true })
  })

  it('counts a commander as a card of the creatures band, ignores phased-out permanents and attachments', () => {
    expect(bandFill({}, true)).toEqual({ creatures: true, permanents: false })
    expect(bandFill({ a: perm(['CREATURE'], { phasedIn: false }) }, false)).toEqual({ creatures: false, permanents: false })
    const host = perm(['CREATURE'], { attachments: ['aura'] })
    const aura = perm(['ENCHANTMENT'])
    expect(bandFill({ host, aura }, false)).toEqual({ creatures: true, permanents: false })
  })

  it('draws a land that is a creature (Dryad Arbor, an animated Mutavault) with the creatures', () => {
    expect(bandFill({ a: perm(['LAND', 'CREATURE']) }, false)).toEqual({ creatures: true, permanents: false })
    expect(permanentKind(perm(['ARTIFACT', 'CREATURE']))).toBe('creatures')
  })

  it('docks sagas and planeswalkers into the creatures band', () => {
    expect(bandFill({ a: perm(['PLANESWALKER']) }, false)).toEqual({ creatures: true, permanents: false })
  })

  it('BRD-2: planeswalkers, sagas and battles fill the creatures band', () => {
    expect(bandFill({ a: perm(['PLANESWALKER']) }, false)).toEqual({ creatures: true, permanents: false })
    expect(bandFill({ a: perm(['SAGA']) }, false)).toEqual({ creatures: true, permanents: false })
    expect(bandFill({ a: perm(['PLANESWALKER']), b: perm(['CREATURE']) }, false)).toEqual({ creatures: true, permanents: false })
  })
})

describe('bandShares', () => {
  it('keeps the equal split when both bands are filled or both are empty', () => {
    expect(bandShares({ creatures: true, permanents: true })).toMatchObject({ tallest: 0.5, uneven: false })
    expect(bandShares({ creatures: false, permanents: false })).toMatchObject({ tallest: 0.5, uneven: false })
  })

  it('gives the height of an empty band to the filled one', () => {
    const s = bandShares({ creatures: false, permanents: true })
    expect(s).toEqual({ creaturesFr: BAND_FR_EMPTY, permanentsFr: BAND_FR_FULL, tallest: 0.8, uneven: true })
    expect(bandShares({ creatures: true, permanents: false }).creaturesFr).toBe(BAND_FR_FULL)
  })
})

describe('isManaRock', () => {
  it('detects mana-producing artifacts from Oracle rules', () => {
    expect(isManaRock(perm(['Artifact'], { name: 'Sol Ring', rules: ['{T}: Add {C}{C}.'] }))).toBe(true)
    expect(isManaRock(perm(['Artifact'], {
      name: 'Arcane Signet',
      rules: ["{T}: Add one mana of any color in your commander's color identity."],
    }))).toBe(true)
    expect(isManaRock(perm(['Artifact'], { name: 'Dimir Signet', rules: ['{1}, {T}: Add {U}{B}.'] }))).toBe(true)
    expect(isManaRock(perm(['Artifact'], {
      name: 'Talisman of Dominance',
      rules: ['{T}: Add {C}.', '{T}: Add {U} or {B}. Talisman of Dominance deals 1 damage to you.'],
    }))).toBe(true)
    expect(isManaRock(perm(['Artifact'], { name: 'Gilded Lotus', rules: ['{T}: Add three mana of any one color.'] }))).toBe(true)
    expect(isManaRock(perm(['Artifact'], {
      name: 'Treasure',
      isToken: true,
      rules: ['{T}, Sacrifice this artifact: Add one mana of any color.'],
    }))).toBe(true)
  })

  it('recognizes canonical mana rocks when rules are omitted and rejects unknown ruleless artifacts', () => {
    expect(isManaRock(perm(['Artifact'], { name: 'Sol Ring' }))).toBe(true)
    expect(isManaRock(perm(['Artifact'], { name: 'Arcane Signet' }))).toBe(true)
    expect(isManaRock(perm(['Artifact'], { name: 'Fellwar Stone' }))).toBe(true)
    expect(isManaRock(perm(['Artifact'], { name: 'Panharmonicon' }))).toBe(false)
    expect(isManaRock(perm(['Artifact'], { name: 'Sol Ring', rules: ['Draw a card.'] }))).toBe(false)
  })

  it('excludes non-mana artifacts, equipment, enchantments, artifact creatures, and artifact lands', () => {
    expect(isManaRock(perm(['Artifact'], {
      name: 'Skullclamp',
      subTypes: ['Equipment'],
      rules: ['Equipped creature gets +1/-1.', 'Equip {1}'],
    }))).toBe(false)
    expect(isManaRock(perm(['Artifact'], {
      name: 'Paradise Mantle',
      subTypes: ['Equipment'],
      rules: ['Equipped creature has "{T}: Add one mana of any color."'],
    }))).toBe(false)
    expect(isManaRock(perm(['Enchantment'], {
      name: 'Smothering Tithe',
      rules: ['Whenever an opponent draws a card, that player may pay {2}. If the player does not, you create a Treasure token.'],
    }))).toBe(false)
    expect(isManaRock(perm(['Enchantment'], {
      name: 'Rhystic Study',
      rules: ['Whenever an opponent casts a spell, you may draw a card unless that player pays {1}.'],
    }))).toBe(false)
    expect(isManaRock(perm(['Artifact', 'Creature'], {
      name: 'Ornithopter of Paradise',
      rules: ['Flying', '{T}: Add one mana of any color.'],
    }))).toBe(false)
    expect(isManaRock(perm(['Artifact', 'Land'], {
      name: 'Seat of the Synod',
      rules: ['{T}: Add {U}.'],
    }))).toBe(false)
  })
})
