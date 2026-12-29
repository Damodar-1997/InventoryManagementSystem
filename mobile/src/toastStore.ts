/**
 * Short messages at the bottom of the screen that go away by themselves ("Saved", "Removed Rice"), in place of a pop-up
 * that must be closed. One with Undo stays a little longer, so a wrong tap is easy to put right. Drawn by ToastHost
 * (toast.tsx).
 */
export interface Toast {
  id: number
  message: string
  tone: 'info' | 'success'
  undo?: () => void
}

let current: Toast | null = null
let nextId = 1
const listeners = new Set<() => void>()
const emit = () => listeners.forEach((l) => l())

/** Shows a short message; `undo` adds an Undo button that calls it. A new message replaces the one shown. */
export function showToast(message: string, options: { tone?: Toast['tone']; undo?: () => void } = {}) {
  current = { id: nextId++, message, tone: options.tone ?? 'success', undo: options.undo }
  emit()
}

export function hideToast(id: number) {
  if (current?.id !== id) return
  current = null
  emit()
}

export function currentToast(): Toast | null {
  return current
}

export function subscribeToasts(listener: () => void) {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}
