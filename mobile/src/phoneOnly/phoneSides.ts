import { useEffect, useState } from 'react'
import { hostIsSetUp } from './host/store'
import { savedActivationCode } from './shop/licence'
import { liveConfig } from './shop/phones/live'

/** Which parts of the app are set up on this phone: its own shop, the app owner side, a staff phone over Wi-Fi. */
export interface PhoneSides {
  shop: boolean
  host: boolean
  live: boolean
}

export async function sidesOnThisPhone(): Promise<PhoneSides> {
  const [code, host, live] = await Promise.all([savedActivationCode(), hostIsSetUp(), liveConfig()])
  return { shop: !!code, host, live: !!live }
}

/** The sides set up on this phone; null while they are read. */
export function usePhoneSides(): PhoneSides | null {
  const [sides, setSides] = useState<PhoneSides | null>(null)
  useEffect(() => {
    let alive = true
    void sidesOnThisPhone().then((found) => alive && setSides(found))
    return () => {
      alive = false
    }
  }, [])
  return sides
}
