import { ApiError } from '@ims/shared'
import { isNetworkError } from './offline/network'

/** A short sentence for a failed request, in the server's own words where it gave some. */
export function messageOf(error: unknown): string {
  if (error instanceof ApiError) {
    const errors = error.problem?.errors
    if (errors && !Array.isArray(errors)) {
      const first = Object.values(errors).flat()[0]
      if (first) return first
    }
    if (Array.isArray(errors) && errors[0]) return errors[0]
    return error.message
  }
  if (isNetworkError(error)) return 'Cannot reach the server. Check the internet connection.'
  return error instanceof Error ? error.message : 'Something went wrong. Try again.'
}

/**
 * The message for a screen that only shows data, or null when the server just cannot be reached: the Offline badge at
 * the top already says so, and the screen keeps what it had (or the phone's copy).
 */
export function loadErrorOf(error: unknown): string | null {
  if (!error || isNetworkError(error)) return null
  return messageOf(error)
}

/**
 * The server's message for each box of a form it refused ("name", "lines[0].quantity"…), so each shows under its box.
 * Empty for any other error.
 */
export function fieldErrorsOf(error: unknown): Record<string, string> {
  const errors = error instanceof ApiError ? error.problem?.errors : undefined
  if (!errors || Array.isArray(errors)) return {}
  const result: Record<string, string> = {}
  for (const [key, messages] of Object.entries(errors)) {
    const first = Array.isArray(messages) ? messages[0] : messages
    if (first) result[key.charAt(0).toLowerCase() + key.slice(1)] = String(first)
  }
  return result
}

/** The server's machine-readable error code, if any. */
export function codeOf(error: unknown): string | undefined {
  return error instanceof ApiError ? error.code : undefined
}
