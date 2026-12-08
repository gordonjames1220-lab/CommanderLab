import { useEffect, useState, useSyncExternalStore } from 'react'
import { combatImpactUntil, subscribeCombatImpacts } from './combatStrikes'
import { fxEnabled, fxMotionAllowed } from './fx'

export function useCombatHeld<T>(id: string | null | undefined, value: T): T {
  const [released, setReleased] = useState(value)
  const until = useSyncExternalStore(subscribeCombatImpacts, () => combatImpactUntil(id))
  const canHold = fxEnabled() && fxMotionAllowed()
  const wait = !canHold || Object.is(released, value) ? 0 : Math.max(0, until - Date.now())
  const holding = wait > 0

  useEffect(() => {
    if (!holding) {
      setReleased(value)
      return
    }
    const timer = setTimeout(() => setReleased(value), wait)
    return () => clearTimeout(timer)
  }, [value, holding, until, wait])

  return holding ? released : value
}
