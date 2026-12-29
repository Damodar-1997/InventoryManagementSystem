import { useEffect, useRef } from 'react'
import { useLicence } from '../licenceContext'
import { listen } from './link'
import { handleLine, type MainLicence } from './mainPhone'

/**
 * The owner's main phone listens for the shop's other phones while the shop app is open and one of the two features
 * is on (design 11 §9). Draws nothing.
 */
export function MainPhoneLink() {
  const licence = useLicence()
  const on = !!licence.entry?.features.some((f) => f === 'PHONE_LIVE' || f === 'PHONE_SYNC')
  const current = useRef<MainLicence>({ entry: null, live: { state: licence.state, entry: null } })

  // The listener always answers with the latest licence.
  useEffect(() => {
    current.current = { entry: licence.entry, live: { state: licence.state, entry: licence.entry } }
  }, [licence.entry, licence.state])

  useEffect(() => {
    if (!on) return
    const stop = listen((line) => handleLine(line, current.current))
    return () => stop?.()
  }, [on])

  return null
}
