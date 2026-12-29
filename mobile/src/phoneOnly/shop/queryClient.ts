import { QueryClient } from '@tanstack/react-query'

/**
 * The shop's own cache of screen data, apart from the server mode's. Everything is on the phone, so answers are quick
 * and a short stale time keeps the screens fresh. Cleared when someone signs out.
 */
export const shopQueryClient = new QueryClient({
  defaultOptions: {
    queries: { staleTime: 5_000, retry: false },
    mutations: { retry: false },
  },
})
