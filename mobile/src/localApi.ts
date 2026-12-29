/**
 * The phone-only shop (ADR 0020) answers the app's /api/v1 requests on the phone itself. While a shop user is signed
 * in, a handler is set here: the API client (session.ts) sends every request to it instead of a server, and the app
 * counts as online, so the server-mode screens (billing, products, stock, customers) work unchanged.
 *
 * With more phones (design 11) the handler is this phone's own engine (the owner's main phone, or a sync phone with its
 * own copy), or, on a live phone, the link to the main phone. `place` says which, for the few screens that differ.
 */
export type LocalHandler = (url: string, init: RequestInit | undefined) => Promise<Response>

/** main: the owner's phone; sync: a staff phone with its own copy; live: a staff phone working on the main phone. */
export type LocalPlace = 'main' | 'sync' | 'live'

let handler: LocalHandler | null = null
let place: LocalPlace | null = null

export function setLocalHandler(next: LocalHandler | null, where: LocalPlace = 'main'): void {
  handler = next
  place = next ? where : null
}

export function localHandler(): LocalHandler | null {
  return handler
}

/** True while the phone-only shop answers the requests. */
export function isLocalMode(): boolean {
  return handler !== null
}

/** Which phone of a phone-only shop this is, or null in server mode. */
export function localPlace(): LocalPlace | null {
  return place
}
