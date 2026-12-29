/**
 * "Remember me" on the sign-in page. Ticked (the default): the sign-in survives closing the browser, as before. Not
 * ticked: the refresh cookie ends when the browser closes (a shared shop computer). The choice is kept in this
 * browser; while it is off, every request carries X-Remember-Me: no, so the server sets the cookie without an expiry
 * on sign-in and on every refresh (backend AuthEndpoints.RememberMeHeader).
 */
const key = 'ims.rememberMe'

export function rememberMe(): boolean {
  try {
    return localStorage.getItem(key) !== '0'
  } catch {
    return true
  }
}

export function setRememberMe(on: boolean) {
  try {
    if (on) localStorage.removeItem(key)
    else localStorage.setItem(key, '0')
  } catch {
    // Storage blocked: the browser keeps the sign-in as usual.
  }
}

/** fetch that adds X-Remember-Me: no while Remember me is off; otherwise the plain fetch, untouched. */
export const rememberFetch: typeof fetch = (input, init) => {
  if (rememberMe()) return fetch(input, init)
  const headers = new Headers(init?.headers)
  headers.set('X-Remember-Me', 'no')
  return fetch(input, { ...init, headers })
}
