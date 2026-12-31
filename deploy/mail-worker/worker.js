/**
 * SIMS mail helper (ADR 0028): a Cloudflare Worker (free plan) that e-mails a phone-only shop its 6-digit code, for
 * "Forgot password?" and for checking the owner's e-mail. The phone has no server, and a mail service key must never
 * sit inside the APK, so this small Worker keeps the key and sends through Brevo (free plan, about 300 e-mails a day).
 *
 * One file, no packages: paste it into the Cloudflare dashboard (Workers → Create → Edit code), or deploy it with
 * wrangler. Settings (Worker → Settings → Variables and secrets):
 *   BREVO_API_KEY  (secret)  the Brevo API key (Brevo → SMTP & API → API keys)
 *   SENDER_EMAIL   (text)    the sender address, verified in Brevo (Brevo → Senders)
 *   GIST_ID        (text)    the licence gist id, the same as "gistId" in mobile/app.json
 *   GITHUB_TOKEN   (secret, optional) any GitHub key; it only lifts GitHub's limit for reading the licence list
 *   LIMITS         (KV namespace binding, optional) counts e-mails, to stop misuse; strongly advised
 *
 * Safety:
 * - Only a real shop can ask: the request carries the shop's activation code, and its lookup id must be in the
 *   licence list. The code itself is never stored or logged.
 * - The e-mail text is fixed. Only the 6 digits change, so nobody can use this to send their own words or links.
 * - With LIMITS bound: at most 5 e-mails an hour and 10 a day per shop, and 10 a day per address.
 */

const CODE_PURPOSES = new Set(['reset', 'verify'])
const LANGUAGES = new Set(['en', 'te', 'hi'])
const LIST_CACHE_SECONDS = 60
const LIMITS = [
  { key: (shop) => `shop-hour:${shop}:${new Date().toISOString().slice(0, 13)}`, max: 5, ttl: 3700 },
  { key: (shop) => `shop-day:${shop}:${new Date().toISOString().slice(0, 10)}`, max: 10, ttl: 90000 },
]
const ADDRESS_LIMIT = { max: 10, ttl: 90000 }

const TEXTS = {
  en: {
    reset: { subject: 'Your SIMS code to reset the password', intro: 'Use this code in the SIMS app to set a new password:' },
    verify: { subject: 'Your SIMS code to check your e-mail', intro: 'Use this code in the SIMS app to save this e-mail:' },
    note: 'The code works once, for 10 minutes. If you did not ask for it, you can ignore this e-mail.',
  },
  te: {
    reset: { subject: 'పాస్‌వర్డ్ మార్చడానికి మీ SIMS కోడ్', intro: 'కొత్త పాస్‌వర్డ్ పెట్టడానికి SIMS యాప్‌లో ఈ కోడ్ వాడండి:' },
    verify: { subject: 'మీ ఇ-మెయిల్ చెక్ చేయడానికి మీ SIMS కోడ్', intro: 'ఈ ఇ-మెయిల్ సేవ్ చేయడానికి SIMS యాప్‌లో ఈ కోడ్ వాడండి:' },
    note: 'ఈ కోడ్ ఒక్కసారే, 10 నిమిషాలు మాత్రమే పని చేస్తుంది. మీరు అడగకపోతే, ఈ ఇ-మెయిల్‌ను పట్టించుకోకండి.',
  },
  hi: {
    reset: { subject: 'पासवर्ड बदलने के लिए आपका SIMS कोड', intro: 'नया पासवर्ड रखने के लिए SIMS ऐप में यह कोड डालें:' },
    verify: { subject: 'आपका ई-मेल जाँचने के लिए SIMS कोड', intro: 'यह ई-मेल सेव करने के लिए SIMS ऐप में यह कोड डालें:' },
    note: 'यह कोड एक ही बार, 10 मिनट तक काम करता है। अगर आपने नहीं माँगा, तो इस ई-मेल को अनदेखा करें।',
  },
}

let cachedList = null

export default {
  async fetch(request, env) {
    if (request.method === 'GET' && new URL(request.url).pathname === '/check') return answer(200, await check(env))
    if (request.method === 'GET') return answer(200, { ok: true, service: 'sims-mail' })
    if (request.method !== 'POST' || new URL(request.url).pathname !== '/send-code') return answer(404, { error: 'not_found' })
    if (!env.BREVO_API_KEY || !env.SENDER_EMAIL || !env.GIST_ID) return answer(500, { error: 'not_set_up' })

    let body
    try {
      body = await request.json()
    } catch {
      return answer(400, { error: 'bad_request' })
    }
    const to = typeof body.to === 'string' ? body.to.trim().toLowerCase() : ''
    const code = typeof body.code === 'string' ? body.code : ''
    const purpose = typeof body.purpose === 'string' ? body.purpose : ''
    const lang = LANGUAGES.has(body.lang) ? body.lang : 'en'
    const activation = normalizeCode(typeof body.activationCode === 'string' ? body.activationCode : '')
    if (!isEmail(to) || !/^\d{6}$/.test(code) || !CODE_PURPOSES.has(purpose) || activation.length !== 20) return answer(400, { error: 'bad_request' })

    const shop = await lookupId(activation)
    let list
    try {
      list = await licenceList(env)
    } catch (error) {
      return answer(502, { error: 'licence_list', detail: error instanceof Error ? error.message : String(error) })
    }
    if (!list.shops || typeof list.shops !== 'object' || !(shop in list.shops)) return answer(403, { error: 'unknown_shop' })

    if (env.LIMITS) {
      for (const limit of LIMITS) {
        if (!(await countUp(env.LIMITS, limit.key(shop), limit.max, limit.ttl))) return answer(429, { error: 'too_many' })
      }
      const address = await sha256Hex(`address:${to}`)
      if (!(await countUp(env.LIMITS, `address-day:${address.slice(0, 32)}:${new Date().toISOString().slice(0, 10)}`, ADDRESS_LIMIT.max, ADDRESS_LIMIT.ttl))) {
        return answer(429, { error: 'too_many' })
      }
    }

    const text = TEXTS[lang]
    const words = text[purpose]
    const sent = await fetch('https://api.brevo.com/v3/smtp/email', {
      method: 'POST',
      headers: { 'api-key': env.BREVO_API_KEY.trim(), 'content-type': 'application/json', accept: 'application/json' },
      body: JSON.stringify({
        sender: { name: 'SIMS', email: env.SENDER_EMAIL.trim() },
        to: [{ email: to }],
        subject: words.subject,
        textContent: `${words.intro}\n\n${code}\n\n${text.note}`,
        htmlContent:
          `<div style="font-family:Arial,sans-serif;font-size:16px;line-height:1.5;color:#1b1b1f">` +
          `<p>${words.intro}</p>` +
          `<p style="font-size:32px;font-weight:bold;letter-spacing:6px;margin:16px 0">${code}</p>` +
          `<p style="color:#55555f">${text.note}</p></div>`,
      }),
    })
    if (!sent.ok) {
      const why = await brevoSays(sent)
      console.log(`Brevo refused: ${why}`)
      return answer(502, { error: 'mail_failed', detail: why })
    }
    return answer(200, { ok: true })
  },
}

/** Brevo's own reason for a refusal, short (no key or address in it). */
async function brevoSays(response) {
  try {
    const body = await response.json()
    return `${response.status} ${body.code ?? ''} ${body.message ?? ''}`.trim().slice(0, 300)
  } catch {
    return String(response.status)
  }
}

/**
 * GET /check: is the helper set up right? Sends no e-mail and shows no key or address, only yes/no and Brevo's reason,
 * so the app owner (or the developer) can see why e-mails do not go out.
 */
async function check(env) {
  const result = {
    settings: { BREVO_API_KEY: !!env.BREVO_API_KEY, SENDER_EMAIL: !!env.SENDER_EMAIL, GIST_ID: !!env.GIST_ID, LIMITS: !!env.LIMITS },
    keyLooksRight: typeof env.BREVO_API_KEY === 'string' && /^xkeysib-[0-9a-f]+-[0-9A-Za-z]+$/.test(env.BREVO_API_KEY),
  }
  if (env.BREVO_API_KEY) {
    const headers = { 'api-key': env.BREVO_API_KEY.trim(), accept: 'application/json' }
    const account = await fetch('https://api.brevo.com/v3/account', { headers })
    result.brevoKeyWorks = account.ok
    if (!account.ok) result.brevoKeyProblem = await brevoSays(account)
    else {
      const info = await account.json()
      result.plan = (info.plan ?? []).map((p) => `${p.type} ${p.credits ?? ''}`.trim())
    }
    if (account.ok && env.SENDER_EMAIL) {
      const senders = await fetch('https://api.brevo.com/v3/senders', { headers })
      if (senders.ok) {
        const wanted = env.SENDER_EMAIL.trim().toLowerCase()
        const found = ((await senders.json()).senders ?? []).find((s) => String(s.email).toLowerCase() === wanted)
        result.senderFound = !!found
        result.senderActive = !!found?.active
        result.senderEmailHasSpaces = env.SENDER_EMAIL !== env.SENDER_EMAIL.trim()
      } else result.senderProblem = await brevoSays(senders)
    }
  }
  if (env.GIST_ID) {
    try {
      const list = await licenceList(env)
      result.licenceShops = Object.keys(list.shops ?? {}).length
    } catch (error) {
      result.licenceProblem = error instanceof Error ? error.message : String(error)
    }
  }
  return result
}

function answer(status, body) {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } })
}

function isEmail(value) {
  return value.length <= 254 && /^[^\s@<>"']+@[^\s@<>"']+\.[a-z]{2,}$/i.test(value)
}

/** The same rules as the app (Crockford base-32): O is 0, I and L are 1, everything else not in the alphabet goes. */
function normalizeCode(input) {
  return input.toUpperCase().replace(/O/g, '0').replace(/[IL]/g, '1').replace(/[^0-9A-HJKMNP-TV-Z]/g, '')
}

async function sha256Hex(text) {
  const bytes = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text)))
  return [...bytes].map((b) => b.toString(16).padStart(2, '0')).join('')
}

/** Where the shop sits in the licence list: the first 16 bytes of sha256("ims-licence-lookup:" + code), as hex. */
async function lookupId(activation) {
  return (await sha256Hex(`ims-licence-lookup:${activation}`)).slice(0, 32)
}

async function licenceList(env) {
  if (cachedList && Date.now() - cachedList.at < LIST_CACHE_SECONDS * 1000) return cachedList.list
  const headers = { 'user-agent': 'sims-mail', accept: 'application/vnd.github+json' }
  if (env.GITHUB_TOKEN) headers.authorization = `Bearer ${env.GITHUB_TOKEN}`
  const response = await fetch(`https://api.github.com/gists/${encodeURIComponent(env.GIST_ID)}`, { headers })
  let text
  if (response.ok) {
    const file = (await response.json()).files?.['licences.json']
    if (!file) throw new Error('no list')
    text = file.truncated || typeof file.content !== 'string' ? await (await fetch(file.raw_url, { headers: { 'user-agent': 'sims-mail' } })).text() : file.content
  } else {
    // GitHub's API limit is shared by many Workers: the raw link has no such limit (it may be a few minutes old).
    const raw = await fetch(`https://gist.githubusercontent.com/raw/${encodeURIComponent(env.GIST_ID)}/licences.json`, { headers: { 'user-agent': 'sims-mail' } })
    if (!raw.ok) throw new Error(`GitHub API ${response.status}, raw link ${raw.status}: check GIST_ID`)
    text = await raw.text()
  }
  const list = JSON.parse(text)
  cachedList = { at: Date.now(), list }
  return list
}

/** Adds one to a counter; false when it is already at its limit. */
async function countUp(kv, key, max, ttl) {
  const now = Number((await kv.get(key)) ?? '0')
  if (now >= max) return false
  await kv.put(key, String(now + 1), { expirationTtl: ttl })
  return true
}
