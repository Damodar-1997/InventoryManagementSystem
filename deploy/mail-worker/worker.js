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
 *   JOINS          (KV namespace binding, optional) staff join packages; LIMITS is used when it is not bound
 *   SYNC           (D1 database binding, optional) the post boxes for internet sync between a shop's phones (ADR 0031)
 *
 * It also keeps staff join packages (ADR 0029), for "Sign in with Shop code" on a staff member's own phone. They live in
 * the KV namespace bound as JOINS, or in LIMITS when there is no JOINS (no extra set-up needed).
 *
 * Safety:
 * - Only a real shop can ask: the request carries the shop's activation code, and its lookup id must be in the
 *   licence list. The code itself is never stored or logged.
 * - A join package is locked on the owner's phone with the staff member's password; the helper cannot open it. It is
 *   given only for the right proof (a hash of the password), at most 5 wrong tries then 15 minutes' wait, and once.
 * - The e-mail text is fixed. Only the 6 digits change, so nobody can use this to send their own words or links.
 *   The welcome e-mail for a new staff member (ADR 0030) adds only checked values: the shop's name (letters, numbers
 *   and spaces, no dots), the user name and the Shop code. Never a password.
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
    if (request.method === 'GET' && !new URL(request.url).pathname.startsWith('/box/')) return answer(200, { ok: true, service: 'sims-mail' })
    const path = new URL(request.url).pathname
    if (path.startsWith('/box/')) return box(path.slice(5), request, env)
    if (request.method === 'POST' && path.startsWith('/join/')) return join(path.slice(6), request, env)
    if (request.method !== 'POST' || path !== '/send-code') return answer(404, { error: 'not_found' })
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
    if (!isEmail(to) || activation.length !== 20) return answer(400, { error: 'bad_request' })
    let mail
    if (purpose === 'welcome') {
      // Only checked, short values go into the fixed text: no links, no free words.
      const userName = typeof body.userName === 'string' ? body.userName.trim() : ''
      const shopCode = typeof body.shopCode === 'string' ? body.shopCode : ''
      if (!/^[A-Za-z0-9.@_-]{3,50}$/.test(userName) || !/^([0-9A-HJKMNP-TV-Z]{6})?$/.test(shopCode)) return answer(400, { error: 'bad_request' })
      mail = welcomeMail(lang, cleanShopName(body.shopName), userName, shopCode)
    } else {
      if (!/^\d{6}$/.test(code) || !CODE_PURPOSES.has(purpose)) return answer(400, { error: 'bad_request' })
      mail = codeMail(lang, purpose, code)
    }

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

    const sent = await fetch('https://api.brevo.com/v3/smtp/email', {
      method: 'POST',
      headers: { 'api-key': env.BREVO_API_KEY.trim(), 'content-type': 'application/json', accept: 'application/json' },
      body: JSON.stringify({
        sender: { name: 'SIMS', email: env.SENDER_EMAIL.trim() },
        to: [{ email: to }],
        subject: mail.subject,
        textContent: mail.text,
        htmlContent: mail.html,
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

const STYLE = 'font-family:Arial,sans-serif;font-size:16px;line-height:1.5;color:#1b1b1f'

function codeMail(lang, purpose, code) {
  const text = TEXTS[lang]
  const words = text[purpose]
  return {
    subject: words.subject,
    text: `${words.intro}\n\n${code}\n\n${text.note}`,
    html:
      `<div style="${STYLE}"><p>${words.intro}</p>` +
      `<p style="font-size:32px;font-weight:bold;letter-spacing:6px;margin:16px 0">${code}</p>` +
      `<p style="color:#55555f">${text.note}</p></div>`,
  }
}

/** The welcome e-mail (ADR 0030): fixed words, the shop's name, the user name and the Shop code. Never a password. */
const WELCOME = {
  en: {
    subject: (shop) => `Welcome to ${shop} on SIMS`,
    added: (shop) => `${shop} added you to the SIMS app.`,
    user: 'Your user name',
    code: 'Shop code',
    own: 'On your phone: install the SIMS app, open "Use on this phone only", then "Staff sign-in". Type the Shop code, your user name and the password.',
    shared: 'Sign in on the shop’s phone with your user name.',
    password: 'The shop owner tells you the password. Nobody from SIMS will ask for it.',
    ignore: 'If you do not know this shop, you can ignore this e-mail.',
  },
  te: {
    subject: (shop) => `SIMS లో ${shop} కు స్వాగతం`,
    added: (shop) => `${shop} మిమ్మల్ని SIMS యాప్‌లో చేర్చింది.`,
    user: 'మీ యూజర్ నేమ్',
    code: 'షాప్ కోడ్',
    own: 'మీ ఫోన్‌లో: SIMS యాప్ ఇన్‌స్టాల్ చేసి, "ఈ ఫోన్‌లో మాత్రమే వాడండి", తర్వాత "స్టాఫ్ సైన్ ఇన్" తెరవండి. షాప్ కోడ్, మీ యూజర్ నేమ్, పాస్‌వర్డ్ టైప్ చేయండి.',
    shared: 'మీ యూజర్ నేమ్‌తో షాప్ ఫోన్‌లో సైన్ ఇన్ చేయండి.',
    password: 'పాస్‌వర్డ్ షాప్ యజమాని చెబుతారు. SIMS నుంచి ఎవరూ దాన్ని అడగరు.',
    ignore: 'ఈ షాప్ మీకు తెలియకపోతే, ఈ ఇ-మెయిల్‌ను పట్టించుకోకండి.',
  },
  hi: {
    subject: (shop) => `SIMS पर ${shop} में आपका स्वागत है`,
    added: (shop) => `${shop} ने आपको SIMS ऐप में जोड़ा है।`,
    user: 'आपका यूज़र नेम',
    code: 'शॉप कोड',
    own: 'अपने फ़ोन पर: SIMS ऐप इंस्टॉल करें, "सिर्फ़ इस फ़ोन पर इस्तेमाल करें", फिर "स्टाफ़ साइन इन" खोलें। शॉप कोड, अपना यूज़र नेम और पासवर्ड डालें।',
    shared: 'अपने यूज़र नेम से दुकान के फ़ोन पर साइन इन करें।',
    password: 'पासवर्ड दुकान के मालिक बताएँगे। SIMS से कोई इसे नहीं माँगेगा।',
    ignore: 'अगर आप इस दुकान को नहीं जानते, तो इस ई-मेल को अनदेखा करें।',
  },
}

function welcomeMail(lang, shop, userName, shopCode) {
  const w = WELCOME[lang]
  const shownCode = shopCode ? `${shopCode.slice(0, 3)}-${shopCode.slice(3)}` : ''
  const lines = [w.added(shop), '', `${w.user}: ${userName}`, ...(shopCode ? [`${w.code}: ${shownCode}`, '', w.own] : ['', w.shared]), '', w.password, '', w.ignore]
  const big = (label, value) => `<p>${label}:<br><span style="font-size:22px;font-weight:bold;letter-spacing:2px">${escapeHtml(value)}</span></p>`
  return {
    subject: w.subject(shop),
    text: lines.join('\n'),
    html:
      `<div style="${STYLE}"><p>${escapeHtml(w.added(shop))}</p>` +
      big(w.user, userName) +
      (shopCode ? big(w.code, shownCode) + `<p>${escapeHtml(w.own)}</p>` : `<p>${escapeHtml(w.shared)}</p>`) +
      `<p>${escapeHtml(w.password)}</p><p style="color:#55555f">${escapeHtml(w.ignore)}</p></div>`,
  }
}

/** The shop's name as the owner typed it, made safe: letters, numbers, spaces and a few marks; no dots, so no links. */
function cleanShopName(value) {
  const name = (typeof value === 'string' ? value : '').replace(/[^\p{L}\p{M}\p{N} &'()-]/gu, ' ').replace(/\s+/g, ' ').trim().slice(0, 60).trim()
  return name || 'Your shop'
}

function escapeHtml(text) {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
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
    settings: { BREVO_API_KEY: !!env.BREVO_API_KEY, SENDER_EMAIL: !!env.SENDER_EMAIL, GIST_ID: !!env.GIST_ID, LIMITS: !!env.LIMITS, JOINS: !!env.JOINS },
    staffSignIn: !!(env.JOINS ?? env.LIMITS) && !!env.GIST_ID,
    internetSync: !!env.SYNC && !!env.GIST_ID,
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

// ---- Staff join packages (ADR 0029) ----

const JOIN_DAYS = 30
const JOIN_MAX_CHARS = 20 * 1024 * 1024
const JOIN_TRIES = 5
const JOIN_WAIT_MINUTES = 15

/**
 * POST /join/claim  {activationCode, shopCode}                              the owner's phone takes a Shop code
 * POST /join/put    {activationCode, shopCode, userKey, proof, wrapped, package}   a package for one person
 * POST /join/delete {activationCode, shopCode, userKey}                     the person was switched off, or the phone removed
 * POST /join/take   {shopCode, userKey, proof}                              a staff phone signs in: the package, once
 */
async function join(action, request, env) {
  const store = env.JOINS ?? env.LIMITS
  if (!store || !env.GIST_ID) return answer(500, { error: 'not_set_up' })
  let body
  try {
    body = await request.json()
  } catch {
    return answer(400, { error: 'bad_request' })
  }
  const shopCode = typeof body.shopCode === 'string' ? body.shopCode : ''
  const userKey = typeof body.userKey === 'string' ? body.userKey : ''
  if (!/^[0-9A-HJKMNP-TV-Z]{6}$/.test(shopCode)) return answer(400, { error: 'bad_request' })
  if (action !== 'claim' && !/^[0-9a-f]{64}$/.test(userKey)) return answer(400, { error: 'bad_request' })

  let list
  try {
    list = await licenceList(env)
  } catch (error) {
    return answer(502, { error: 'licence_list', detail: error instanceof Error ? error.message : String(error) })
  }
  const shops = list.shops && typeof list.shops === 'object' ? list.shops : {}
  const owner = await store.get(`shopcode:${shopCode}`)
  const metaKey = `join:${shopCode}:${userKey}`
  const packageKey = `joinpkg:${shopCode}:${userKey}`

  if (action === 'take') {
    const proof = typeof body.proof === 'string' ? body.proof : ''
    if (!/^[0-9a-f]{64}$/.test(proof)) return answer(400, { error: 'bad_request' })
    // An unknown shop, an unknown person and a wrong password all get the same answer, so nobody learns which exist.
    if (!owner || !(owner in shops)) return answer(403, { error: 'wrong' })
    const meta = JSON.parse((await store.get(metaKey)) ?? 'null')
    if (!meta) return answer(403, { error: 'wrong' })
    if (meta.waitUntil && Date.parse(meta.waitUntil) > Date.now()) return answer(429, { error: 'wait', until: meta.waitUntil })
    if (!sameText(meta.proof, proof)) {
      const tries = (meta.tries ?? 0) + 1
      const locked = tries >= JOIN_TRIES
      const next = locked ? { ...meta, tries: 0, waitUntil: new Date(Date.now() + JOIN_WAIT_MINUTES * 60_000).toISOString() } : { ...meta, tries }
      await store.put(metaKey, JSON.stringify(next), { expirationTtl: JOIN_DAYS * 86400 })
      return locked ? answer(429, { error: 'wait', until: next.waitUntil }) : answer(403, { error: 'wrong' })
    }
    const pkg = await store.get(packageKey)
    if (!pkg) return answer(403, { error: 'wrong' })
    // Once only: the package names one phone, so a second phone must not get it too.
    await store.delete(metaKey)
    await store.delete(packageKey)
    return answer(200, { ok: true, wrapped: meta.wrapped, package: pkg })
  }

  // The owner's phone: its activation code must be in the list, and the Shop code must be its own.
  const activation = normalizeCode(typeof body.activationCode === 'string' ? body.activationCode : '')
  if (activation.length !== 20) return answer(400, { error: 'bad_request' })
  const shop = await lookupId(activation)
  if (!(shop in shops)) return answer(403, { error: 'unknown_shop' })
  if (owner && owner !== shop) return answer(409, { error: 'shop_code_taken' })

  if (action === 'claim') {
    if (!owner) await store.put(`shopcode:${shopCode}`, shop)
    return answer(200, { ok: true })
  }
  if (!owner) return answer(409, { error: 'shop_code_not_claimed' })

  if (action === 'delete') {
    await store.delete(metaKey)
    await store.delete(packageKey)
    return answer(200, { ok: true })
  }

  if (action === 'put') {
    const pkg = typeof body.package === 'string' ? body.package : ''
    const proof = typeof body.proof === 'string' ? body.proof : ''
    const wrapped = typeof body.wrapped === 'string' ? body.wrapped : ''
    if (!pkg || !/^[0-9a-f]{64}$/.test(proof) || !wrapped || wrapped.length > 200) return answer(400, { error: 'bad_request' })
    if (pkg.length > JOIN_MAX_CHARS) return answer(413, { error: 'too_big' })
    const ttl = { expirationTtl: JOIN_DAYS * 86400 }
    await store.put(packageKey, pkg, ttl)
    await store.put(metaKey, JSON.stringify({ proof, wrapped, tries: 0 }), ttl)
    return answer(200, { ok: true })
  }
  return answer(404, { error: 'not_found' })
}

/** Compares two strings in the same time whatever they hold. */
function sameText(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string' || a.length !== b.length) return false
  let diff = 0
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i)
  return diff === 0
}

// ---- Post boxes for internet sync (ADR 0031) ----

const BOX_MAX_CHARS = 20 * 1024 * 1024
/** D1 keeps at most 2 MB in one row: a bigger packet is kept in parts. Packets are plain ASCII (sealed, base64). */
const BOX_PART_CHARS = 1_900_000
const BOX_DAYS = 30
const BOX_PUTS_A_DAY = 3000
let boxTablesReady = false

/**
 * GET /box/<id>   (If-None-Match: <tag>)  the packet in the box, or 304 when it is the one the phone already has
 * PUT /box/<id>   (X-Ims-Code: <activation code>, body: the packet)  replaces what is in the box
 *
 * A box id is a hash of the phone's own key (64 hex), so only the owner's phone and that staff phone know it. The
 * packets are sealed with that key too: the helper stores them and cannot read them. Only shops in the licence list
 * may store anything. One packet per box: each one holds everything the other phone has not confirmed yet, so a
 * packet that was never picked up is simply replaced. Boxes nobody touched for 30 days are emptied.
 */
async function box(id, request, env) {
  if (!env.SYNC) return answer(500, { error: 'not_set_up' })
  if (id !== 'many' && !/^[0-9a-f]{64}$/.test(id)) return answer(400, { error: 'bad_request' })
  if (!boxTablesReady) {
    await env.SYNC.batch([
      env.SYNC.prepare('CREATE TABLE IF NOT EXISTS boxes (id TEXT NOT NULL, part INTEGER NOT NULL, parts INTEGER NOT NULL, tag TEXT NOT NULL, at INTEGER NOT NULL, data TEXT NOT NULL, PRIMARY KEY (id, part))'),
      env.SYNC.prepare('CREATE TABLE IF NOT EXISTS box_puts (shop TEXT NOT NULL, day TEXT NOT NULL, n INTEGER NOT NULL, PRIMARY KEY (shop, day))'),
    ])
    boxTablesReady = true
  }

  // POST /box/many {boxes: [{id, tag}]}: which of up to 50 boxes hold a packet the phone has not seen (the owner's
  // phone looks at all its staff phones' boxes with one request).
  if (id === 'many') {
    if (request.method !== 'POST') return answer(405, { error: 'not_allowed' })
    let list
    try {
      list = (await request.json()).boxes
    } catch {
      return answer(400, { error: 'bad_request' })
    }
    if (!Array.isArray(list) || list.length > 50 || !list.every((b) => b && /^[0-9a-f]{64}$/.test(b.id))) return answer(400, { error: 'bad_request' })
    if (list.length === 0) return answer(200, { changed: [] })
    const rows = (await env.SYNC.prepare(`SELECT id, tag FROM boxes WHERE part = 0 AND id IN (${list.map(() => '?').join(', ')})`).bind(...list.map((b) => b.id)).all()).results ?? []
    const seen = new Map(list.map((b) => [b.id, b.tag ?? null]))
    return answer(200, { changed: rows.filter((r) => seen.get(r.id) !== r.tag).map((r) => r.id) })
  }
  if (request.method === 'GET') {
    const head = await env.SYNC.prepare('SELECT parts, tag FROM boxes WHERE id = ? AND part = 0').bind(id).first()
    if (!head) return new Response(null, { status: 404, headers: { 'cache-control': 'no-store' } })
    if (request.headers.get('if-none-match') === head.tag) return new Response(null, { status: 304, headers: { etag: head.tag, 'cache-control': 'no-store' } })
    const rows = (await env.SYNC.prepare('SELECT data FROM boxes WHERE id = ? AND tag = ? ORDER BY part').bind(id, head.tag).all()).results ?? []
    // Replaced while reading: the phone asks again next time.
    if (rows.length !== head.parts) return answer(409, { error: 'changing' })
    return new Response(rows.map((r) => r.data).join(''), { status: 200, headers: { etag: head.tag, 'content-type': 'text/plain', 'cache-control': 'no-store' } })
  }

  if (request.method !== 'PUT') return answer(405, { error: 'not_allowed' })
  if (!env.GIST_ID) return answer(500, { error: 'not_set_up' })
  const activation = normalizeCode(request.headers.get('x-ims-code') ?? '')
  if (activation.length !== 20) return answer(400, { error: 'bad_request' })
  const size = Number(request.headers.get('content-length') ?? '0')
  if (size > BOX_MAX_CHARS) return answer(413, { error: 'too_big' })
  let list
  try {
    list = await licenceList(env)
  } catch (error) {
    return answer(502, { error: 'licence_list', detail: error instanceof Error ? error.message : String(error) })
  }
  const shop = await lookupId(activation)
  if (!list.shops || typeof list.shops !== 'object' || !(shop in list.shops)) return answer(403, { error: 'unknown_shop' })

  const day = new Date().toISOString().slice(0, 10)
  const count = await env.SYNC.prepare('INSERT INTO box_puts (shop, day, n) VALUES (?, ?, 1) ON CONFLICT (shop, day) DO UPDATE SET n = n + 1 RETURNING n').bind(shop, day).first()
  if ((count?.n ?? 0) > BOX_PUTS_A_DAY) return answer(429, { error: 'too_many' })

  const text = await request.text()
  if (!text || text.length > BOX_MAX_CHARS || !/^[\x20-\x7e]*$/.test(text.slice(0, 200))) return answer(text ? 413 : 400, { error: text ? 'too_big' : 'bad_request' })
  const parts = Math.ceil(text.length / BOX_PART_CHARS)
  const tag = `"${Date.now().toString(36)}-${crypto.randomUUID().slice(0, 8)}"`
  const at = Date.now()
  const statements = [env.SYNC.prepare('DELETE FROM boxes WHERE id = ?').bind(id)]
  for (let part = 0; part < parts; part++) {
    statements.push(
      env.SYNC.prepare('INSERT INTO boxes (id, part, parts, tag, at, data) VALUES (?, ?, ?, ?, ?, ?)').bind(id, part, parts, tag, at, text.slice(part * BOX_PART_CHARS, (part + 1) * BOX_PART_CHARS)),
    )
  }
  await env.SYNC.batch(statements)
  // Now and then: empty the boxes nobody touched for 30 days, and old counters.
  if (Math.random() < 0.02) {
    await env.SYNC.batch([
      env.SYNC.prepare('DELETE FROM boxes WHERE at < ?').bind(at - BOX_DAYS * 86400_000),
      env.SYNC.prepare('DELETE FROM box_puts WHERE day < ?').bind(new Date(at - 7 * 86400_000).toISOString().slice(0, 10)),
    ])
  }
  return new Response(JSON.stringify({ ok: true }), { status: 200, headers: { etag: tag, 'content-type': 'application/json', 'cache-control': 'no-store' } })
}
