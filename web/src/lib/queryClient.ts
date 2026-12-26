import { QueryClient } from '@tanstack/react-query'
import { ApiError } from '@ims/shared'

/** Errors the user cannot fix by retrying (refusals, validation, not found) are not retried. */
function shouldRetry(failureCount: number, error: unknown) {
  if (error instanceof ApiError && error.status >= 400 && error.status < 500) return false
  return failureCount < 2
}

export function createQueryClient() {
  return new QueryClient({
    defaultOptions: {
      queries: { staleTime: 30_000, refetchOnWindowFocus: false, retry: shouldRetry },
      mutations: { retry: false },
    },
  })
}

/** The app's single cache; tests make their own with {@link createQueryClient}. */
export const queryClient = createQueryClient()

export const meContextKey = ['me', 'context'] as const
