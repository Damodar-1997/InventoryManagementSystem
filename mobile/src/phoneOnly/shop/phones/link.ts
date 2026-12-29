import { PHONE_LINK_PORT } from '@ims/shared/licence'
import * as Network from 'expo-network'

/**
 * The Wi-Fi link between the phones of one shop (design 11 §4, §5.5): short connections on port 47615 of the local
 * network, one line of text each way (a locked message, design 11 §9). It needs react-native-tcp-socket, which is native
 * code: an APK built before it was added (or Expo Go) has no link, and the screens offer sync by file instead.
 */

interface Socket {
  setEncoding: (encoding: 'utf8') => void
  on: (event: string, listener: (arg: never) => void) => void
  write: (data: string) => void
  end: () => void
  destroy: () => void
  setTimeout?: (ms: number, callback?: () => void) => void
}
interface Server {
  listen: (options: { port: number; host: string; reuseAddress?: boolean }, callback?: () => void) => void
  on: (event: string, listener: (arg: never) => void) => void
  close: () => void
}
interface TcpModule {
  createConnection: (options: { host: string; port: number; timeout?: number }, callback: () => void) => Socket
  createServer: (listener: (socket: Socket) => void) => Server
}

let loaded: TcpModule | null | undefined

function tcp(): TcpModule | null {
  if (loaded !== undefined) return loaded
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports -- loaded only when used: the app must still start without it
    const mod = require('react-native-tcp-socket') as { default?: TcpModule } & TcpModule
    loaded = mod.default ?? mod
    if (typeof loaded.createConnection !== 'function') loaded = null
  } catch {
    loaded = null
  }
  return loaded
}

/** False in an APK made before the link was added: only sync by file works there. */
export function linkAvailable(): boolean {
  return tcp() !== null
}

export class LinkError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'LinkError'
  }
}

/** This phone's address on the Wi-Fi (or its own hotspot), or null without one. */
export async function wifiAddress(): Promise<string | null> {
  try {
    const ip = await Network.getIpAddressAsync()
    return ip && ip !== '0.0.0.0' ? `${ip}:${PHONE_LINK_PORT}` : null
  } catch {
    return null
  }
}

function splitAddress(address: string): { host: string; port: number } {
  const [host, port] = address.split(':')
  return { host: host!, port: Number(port) || PHONE_LINK_PORT }
}

/** Sends one line to the main phone and waits for its one-line answer. */
export function sendLine(address: string, line: string, timeoutMs = 60_000): Promise<string> {
  const mod = tcp()
  if (!mod) return Promise.reject(new LinkError('This needs the new app. Use sync by file, or ask for the new app.'))
  return new Promise((resolve, reject) => {
    let answer = ''
    let done = false
    const finish = (error: Error | null, value?: string) => {
      if (done) return
      done = true
      clearTimeout(timer)
      try {
        socket.destroy()
      } catch {
        // Already closed.
      }
      if (error) reject(error)
      else resolve(value!)
    }
    const timer = setTimeout(() => finish(new LinkError('The owner’s phone did not answer. Is the shop app open on it, on the same Wi-Fi?')), timeoutMs)
    const socket = mod.createConnection({ ...splitAddress(address), timeout: timeoutMs }, () => socket.write(`${line}\n`))
    socket.setEncoding('utf8')
    socket.on('data', (chunk: never) => {
      // Only the new piece is searched for the end of the line: a big answer comes in many pieces.
      const piece = String(chunk)
      const end = piece.indexOf('\n')
      if (end < 0) answer += piece
      else finish(null, answer + piece.slice(0, end))
    })
    socket.on('error', () => finish(new LinkError('Can’t reach the owner’s phone. Is it on the same Wi-Fi, with the shop app open?')))
    socket.on('close', () => finish(new LinkError('The owner’s phone closed the link. Try again.')))
  })
}

/**
 * Listens for the shop's other phones (main phone only, while the shop app is open). Each connection sends one line;
 * the answer is one line back. Returns a function that stops listening.
 */
export function listen(onLine: (line: string) => Promise<string>, onError?: (message: string) => void): (() => void) | null {
  const mod = tcp()
  if (!mod) return null
  const server = mod.createServer((socket) => {
    let received = ''
    let answered = false
    socket.setEncoding('utf8')
    // A phone that connects and then goes quiet is let go after 2 minutes, so no link stays open for nothing.
    socket.setTimeout?.(120_000, () => socket.destroy())
    socket.on('data', (chunk: never) => {
      if (answered) return
      // Only the new piece is searched for the end of the line: a big sync comes in many pieces, and searching all of
      // it again each time would keep the phone busy (and warm) for nothing.
      const piece = String(chunk)
      const end = piece.indexOf('\n')
      received += end < 0 ? piece : piece.slice(0, end)
      // A sync with pictures can be large, but not endless.
      if (received.length > 64_000_000) {
        answered = true
        socket.destroy()
        return
      }
      if (end < 0) return
      answered = true
      // The whole message is in: the answer may take a while (a big sync), so the quiet-time limit no longer applies.
      socket.setTimeout?.(0)
      void onLine(received)
        .then((answer) => {
          socket.write(`${answer}\n`)
          socket.end()
        })
        .catch(() => socket.destroy())
    })
    socket.on('error', () => socket.destroy())
  })
  server.on('error', () => onError?.('The owner’s phone could not open the Wi-Fi link. Close and open the app.'))
  server.listen({ port: PHONE_LINK_PORT, host: '0.0.0.0', reuseAddress: true })
  return () => {
    try {
      server.close()
    } catch {
      // Already closed.
    }
  }
}
