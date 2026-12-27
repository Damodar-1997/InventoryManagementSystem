import { ApiError } from '@ims/shared'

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
  if (error instanceof TypeError) return 'Cannot reach the server. Check the internet connection.'
  return error instanceof Error ? error.message : 'Something went wrong. Try again.'
}

/** The server's machine-readable error code, if any. */
export function codeOf(error: unknown): string | undefined {
  return error instanceof ApiError ? error.code : undefined
}
