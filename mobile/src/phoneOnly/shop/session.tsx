import { isLanguage, languageStore, type MeContext } from '@ims/shared'
import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react'
import { chooseLanguage } from '../../i18n'
import { getShopMeta, setShopMeta, shopDatabase } from './db'
import { setEnginePhone, shopEngine } from './engine'
import { applyBusinessStarter } from './engine/catalog'
import { changeOwnPassword, localContext, savedSession, setUserLanguage, shopBusiness, signInLocal, signOutLocal, type ShopBusiness, type SignedInUser } from './identity'
import { useLicence } from './licenceContext'
import { enginePhoneOf, syncRole } from './phones/role'
import { ShopSessionContext, type ShopSessionValue } from './sessionContext'

/**
 * Who is signed in on the shop phone. What they may do is worked out again whenever the licence changes: new
 * features, or the shop stopping (then only looking is allowed). On a sync phone (design 11) the engine works with the
 * phone's own number series and the staff phone's limits.
 */
export function ShopSessionProvider({ children }: { children: ReactNode }) {
  const licence = useLicence()
  const [loaded, setLoaded] = useState(false)
  const [business, setBusiness] = useState<ShopBusiness | null>(null)
  const [user, setUser] = useState<SignedInUser | null>(null)
  const [computed, setComputed] = useState<MeContext | null>(null)
  const [place, setPlace] = useState<'main' | 'sync'>('main')

  const reload = useCallback(async () => {
    const [nextBusiness, nextUser, role] = await Promise.all([shopBusiness(), savedSession(), syncRole()])
    setEnginePhone(enginePhoneOf(role))
    setPlace(role ? 'sync' : 'main')
    setBusiness(nextBusiness)
    setUser(nextUser)
    setLoaded(true)
  }, [])

  useEffect(() => {
    void (async () => {
      await reload()
    })()
  }, [reload])

  const features = licence.entry?.features
  const businessType = licence.entry?.businessType ?? 'general'
  const stopped = licence.state.stopped !== null
  useEffect(() => {
    if (!user || !business) return
    let current = true
    void (async () => {
      const next = await localContext(user.id, features ?? [], stopped, businessType)
      if (current) setComputed(next)
    })()
    return () => {
      current = false
    }
  }, [user, business, features, stopped, businessType])

  // The business type's starting units and categories (ADR 0032), once per type, on the owner's phone.
  useEffect(() => {
    if (!business || place !== 'main' || businessType === 'general') return
    void (async () => {
      if ((await getShopMeta<string>('starterApplied')) === businessType) return
      await applyBusinessStarter(await shopDatabase(), businessType)
      await setShopMeta('starterApplied', businessType)
    })().catch(() => undefined)
  }, [business, place, businessType])

  // A context worked out for someone who has since signed out is never used.
  const context = user && business && computed?.user.id === user.id ? computed : null

  // The user's own language, as in server mode.
  useEffect(() => {
    if (isLanguage(user?.language)) languageStore.set(user.language)
  }, [user])

  const value = useMemo<ShopSessionValue>(
    () => ({
      place,
      handler: shopEngine,
      status: !loaded ? 'starting' : !business ? 'setUp' : !user ? 'signedOut' : 'signedIn',
      business,
      user,
      context,
      signIn: async (userName, password) => {
        setUser(await signInLocal(userName, password))
      },
      signOut: async () => {
        if (user) await signOutLocal(user.id)
        setUser(null)
      },
      changePassword: async (current, next) => {
        if (user) await changeOwnPassword(user.id, current, next)
      },
      reload,
      can: ({ feature, permission }) =>
        !!context && (!feature || context.enabledFeatures.includes(feature)) && (!permission || context.permissions.includes(permission)),
      chooseLanguage: async (language) => {
        if (!isLanguage(language)) return
        await chooseLanguage(language, false)
        if (user) {
          await setUserLanguage(user.id, language)
          setUser({ ...user, language })
        }
      },
    }),
    [place, loaded, business, user, context, reload],
  )

  return <ShopSessionContext.Provider value={value}>{children}</ShopSessionContext.Provider>
}
