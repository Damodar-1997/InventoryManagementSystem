import type { MeContext } from '@ims/shared'
import type { LocalHandler } from '../../../localApi'
import { salesSettings, updateSalesSettings } from '../admin'
import { getShopMeta, shopDatabase } from '../db'
import { ShopError } from '../identity'
import {
  approveProduct,
  createUnit,
  listCategories,
  listProducts,
  listUnits,
  ownWaitingProduct,
  pictureAsBase64,
  pictureFromBase64,
  pictureUriOf,
  productDetail,
  rejectProduct,
  removeProductPicture,
  saveCategory,
  saveProduct,
  saveProductPicture,
  seedShop,
  setProductStatus,
  waitingProducts,
} from './catalog'
import { dashboard, shopReport } from './reports'
import { billingSetup, cancelInvoice, collectPayment, createInvoice, customerLedger, getCustomer, getInvoice, listCustomers, listInvoices, lookupCustomers, messagingStatus, saleProducts, saveCustomer } from './sales'
import { createAdjustment, listStock, listWarehouses, productMovements, productStock } from './stock'
import { MAIN_PHONE, mainPhoneOnly, need, onMainPhone, Problem, rule, type Ctx, type RequestPhone } from './support'

export { MAIN_PHONE, type RequestPhone } from './support'

/**
 * The phone-only shop's answer to the app's /api/v1 requests (localApi.ts). Each request runs with the signed-in
 * person's permissions as worked out on the phone; a stopped licence leaves only the looking permissions, so every
 * change is refused here as on the server.
 */
let signedIn: MeContext | null = null
let thisPhone: RequestPhone = MAIN_PHONE

/** The signed-in person's access, as the shop session works it out (null after signing out). */
export function setEngineActor(actor: MeContext | null): void {
  signedIn = actor
}

/** Which phone this is: the owner's main phone, or a sync phone with its series (design 11). */
export function setEnginePhone(phone: RequestPhone): void {
  thisPhone = phone
}

type Handler = (ctx: Ctx, match: string[], params: URLSearchParams, body: unknown) => Promise<unknown>

interface Route {
  method: string
  pattern: RegExp
  handler: Handler
  /** The HTTP status of a success: 201 for a new document, 204 for nothing. */
  status?: number | ((result: unknown) => number)
  /** Only on the owner's phone: products, categories and settings (design 11 §6). */
  mainOnly?: string
}

const ID = '([0-9a-fA-F-]{36})'
const created = (result: unknown) => ((result as { created?: boolean }).created === false ? 200 : 201)
const notHere = () => Promise.reject(rule('not_available', 'This phone-only shop sends nothing by itself. Use Open WhatsApp to send it from this phone.'))

const routes: Route[] = [
  { method: 'GET', pattern: /^\/categories$/, handler: (ctx) => listCategories(ctx) },
  { method: 'POST', pattern: /^\/categories$/, handler: (ctx, _m, _p, body) => saveCategory(ctx, null, body as never), status: 201, mainOnly: 'categories' },
  { method: 'PUT', pattern: new RegExp(`^/categories/${ID}$`), handler: (ctx, m, _p, body) => saveCategory(ctx, m[1]!, body as never), mainOnly: 'categories' },
  { method: 'GET', pattern: /^\/units$/, handler: (ctx) => listUnits(ctx) },
  { method: 'POST', pattern: /^\/units$/, handler: (ctx, _m, _p, body) => createUnit(ctx, body as never), status: 201, mainOnly: 'units' },

  { method: 'GET', pattern: /^\/products$/, handler: (ctx, _m, params) => listProducts(ctx, params) },
  { method: 'POST', pattern: /^\/products$/, handler: (ctx, _m, _p, body) => saveProduct(ctx, null, body as never), status: 201 },
  { method: 'GET', pattern: new RegExp(`^/products/${ID}$`), handler: (ctx, m) => productDetail(ctx, m[1]!) },
  { method: 'PUT', pattern: new RegExp(`^/products/${ID}$`), handler: (ctx, m, _p, body) => saveProduct(ctx, m[1]!, body as never), mainOnly: 'products' },
  { method: 'PUT', pattern: new RegExp(`^/products/${ID}/status$`), handler: (ctx, m, _p, body) => setProductStatus(ctx, m[1]!, (body as { status: never }).status), mainOnly: 'products' },
  // The server's own verb for it.
  { method: 'POST', pattern: new RegExp(`^/products/${ID}/status$`), handler: (ctx, m, _p, body) => setProductStatus(ctx, m[1]!, (body as { status: never }).status), mainOnly: 'products' },
  {
    method: 'DELETE',
    pattern: new RegExp(`^/products/${ID}/image$`),
    handler: async (ctx, m) => {
      if (!onMainPhone(ctx)) await ownWaitingProduct(ctx, m[1]!)
      return removeProductPicture(ctx, m[1]!)
    },
  },
  {
    method: 'PUT',
    pattern: new RegExp(`^/products/${ID}/image$`),
    handler: async (ctx, m, _p, body) => {
      // A staff phone may add the picture of its own product while it waits for the owner (design 11 §6).
      if (!onMainPhone(ctx)) await ownWaitingProduct(ctx, m[1]!)
      const uri = pictureUriOf(body) ?? (await pictureFromBase64(body))
      if (!uri) throw new Problem(400, 'Choose a picture.', 'validation_failed')
      return saveProductPicture(ctx, m[1]!, uri)
    },
  },
  { method: 'GET', pattern: /^\/shop\/products\/waiting$/, handler: (ctx) => waitingProducts(ctx), mainOnly: 'new products' },
  { method: 'POST', pattern: new RegExp(`^/shop/products/${ID}/approve$`), handler: (ctx, m) => approveProduct(ctx, m[1]!), mainOnly: 'new products' },
  { method: 'POST', pattern: new RegExp(`^/shop/products/${ID}/reject$`), handler: (ctx, m) => rejectProduct(ctx, m[1]!), mainOnly: 'new products' },
  // Pictures for live phones, which keep no shop data (design 11 §4).
  { method: 'GET', pattern: new RegExp(`^/shop/products/${ID}/picture$`), handler: (ctx, m) => pictureAsBase64(ctx, m[1]!) },

  { method: 'GET', pattern: /^\/inventory\/warehouses$/, handler: (ctx) => listWarehouses(ctx) },
  { method: 'GET', pattern: /^\/inventory\/stock$/, handler: (ctx, _m, params) => listStock(ctx, params) },
  { method: 'GET', pattern: new RegExp(`^/inventory/products/${ID}/stock$`), handler: (ctx, m) => productStock(ctx, m[1]!) },
  { method: 'GET', pattern: new RegExp(`^/inventory/products/${ID}/movements$`), handler: (ctx, m) => productMovements(ctx, m[1]!) },
  { method: 'POST', pattern: /^\/inventory\/adjustments$/, handler: async (ctx, _m, _p, body) => (await createAdjustment(ctx, body as never)).view, status: 201 },

  { method: 'GET', pattern: /^\/sales\/billing\/setup$/, handler: (ctx) => billingSetup(ctx) },
  { method: 'GET', pattern: /^\/sales\/billing\/products$/, handler: (ctx, _m, params) => saleProducts(ctx, params) },
  { method: 'GET', pattern: /^\/sales\/messaging$/, handler: async () => messagingStatus() },
  {
    method: 'GET',
    pattern: /^\/sales\/settings$/,
    handler: async (ctx) => {
      need(ctx, { feature: 'SALES', permission: 'sales.view' })
      return salesSettings()
    },
  },
  { method: 'PUT', pattern: /^\/sales\/settings$/, handler: (ctx, _m, _p, body) => updateSalesSettings(ctx.actor, body as never), mainOnly: 'settings' },
  {
    method: 'POST',
    pattern: /^\/sales\/invoices$/,
    handler: async (ctx, _m, _p, body) => {
      const result = await createInvoice(ctx, body as never)
      return Object.assign(result.view, { created: result.created })
    },
    status: created,
  },
  { method: 'GET', pattern: /^\/sales\/invoices$/, handler: (ctx, _m, params) => listInvoices(ctx, params) },
  { method: 'GET', pattern: new RegExp(`^/sales/invoices/${ID}$`), handler: (ctx, m) => getInvoice(ctx, m[1]!) },
  { method: 'POST', pattern: new RegExp(`^/sales/invoices/${ID}/cancel$`), handler: (ctx, m, _p, body) => cancelInvoice(ctx, m[1]!, body as never) },
  { method: 'POST', pattern: new RegExp(`^/sales/invoices/${ID}/(whatsapp|email)$`), handler: notHere },
  {
    method: 'POST',
    pattern: /^\/sales\/payments$/,
    handler: async (ctx, _m, _p, body) => (await collectPayment(ctx, body as never)).answer,
    status: created,
  },

  { method: 'GET', pattern: /^\/customers$/, handler: (ctx, _m, params) => listCustomers(ctx, params) },
  { method: 'GET', pattern: /^\/customers\/lookup$/, handler: (ctx, _m, params) => lookupCustomers(ctx, params.get('q')) },
  { method: 'POST', pattern: /^\/customers$/, handler: (ctx, _m, _p, body) => saveCustomer(ctx, null, body as never), status: 201 },
  { method: 'GET', pattern: new RegExp(`^/customers/${ID}$`), handler: (ctx, m) => getCustomer(ctx, m[1]!) },
  { method: 'PUT', pattern: new RegExp(`^/customers/${ID}$`), handler: (ctx, m, _p, body) => saveCustomer(ctx, m[1]!, body as never) },
  { method: 'GET', pattern: new RegExp(`^/customers/${ID}/ledger$`), handler: (ctx, m, params) => customerLedger(ctx, m[1]!, params) },
  { method: 'POST', pattern: new RegExp(`^/customers/${ID}/whatsapp-reminder$`), handler: notHere },

  { method: 'GET', pattern: /^\/dashboard$/, handler: (ctx, _m, params) => dashboard(ctx, params.get('who')) },
  { method: 'GET', pattern: /^\/shop\/reports$/, handler: (ctx, _m, params) => shopReport(ctx, params) },
  { method: 'GET', pattern: /^\/me\/context$/, handler: async (ctx) => ctx.actor },
  // The language is saved by the shop session (ShopSessionProvider.chooseLanguage); nothing more to do here.
  { method: 'PUT', pattern: /^\/me\/language$/, handler: async () => undefined, status: 204 },
  { method: 'POST', pattern: /^\/auth\/logout$/, handler: async () => undefined, status: 204 },
]

function json(status: number, body: unknown): Response {
  if (status === 204 || body === undefined) return new Response(null, { status: status === 200 ? 204 : status })
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })
}

function problemResponse(error: unknown): Response {
  if (error instanceof Problem) {
    return json(error.status, { title: error.message, detail: error.message, status: error.status, code: error.code, errors: error.errors, ...error.extra })
  }
  if (error instanceof ShopError) return json(422, { title: error.message, detail: error.message, status: 422, code: 'business_rule' })
  const message = error instanceof Error ? error.message : String(error)
  return json(500, { title: 'Something went wrong on this phone.', detail: `Something went wrong on this phone: ${message}`, status: 500, code: 'internal_error' })
}

/** The handler for localApi.ts, answering for the person set with setEngineActor on this phone. */
export const shopEngine: LocalHandler = (url, init) => runEngine(url, init, signedIn, thisPhone)

let seeded: Promise<void> | null = null

/**
 * Answers one /api/v1 request for a person on a phone. On the owner's phone it also answers live staff phones
 * (phoneLink.ts), with that person's access and that phone (design 11 §4).
 */
export async function runEngine(url: string, init: RequestInit | undefined, actor: MeContext | null, phone: RequestPhone): Promise<Response> {
  try {
    if (!actor) throw new Problem(401, 'Sign in again.', 'unauthenticated')
    const db = await shopDatabase()
    seeded ??= seedShop(db).catch((error: unknown) => {
      seeded = null
      throw error
    })
    await seeded
    const warehouse = await getShopMeta<Ctx['warehouse']>('warehouse', db)
    const branch = await getShopMeta<Ctx['branch']>('branch', db)
    if (!warehouse || !branch) throw new Problem(409, 'This shop is not set up.', 'not_set_up')

    const parsed = /^[a-z]+:\/\/[^/]*(\/[^?#]*)(\?[^#]*)?/i.exec(url) ?? /^(\/[^?#]*)(\?[^#]*)?/.exec(url)
    const fullPath = parsed?.[1] ?? url
    if (!fullPath.startsWith('/api/v1/')) throw new Problem(404, 'Not found.', 'not_found')
    const path = fullPath.slice('/api/v1'.length)
    const params = new URLSearchParams(parsed?.[2] ?? '')
    const method = (init?.method ?? 'GET').toUpperCase()
    const route = routes.find((r) => r.method === method && r.pattern.test(path))
    if (!route) throw new Problem(404, 'This is not available in the phone-only shop.', 'not_found')
    const match = route.pattern.exec(path)!
    const raw = init?.body
    const body = typeof raw === 'string' ? (raw ? (JSON.parse(raw) as unknown) : undefined) : raw
    const ctx: Ctx = { actor, db, warehouse, branch, phone }
    if (route.mainOnly) mainPhoneOnly(ctx, route.mainOnly)
    const result = await route.handler(ctx, [...match], params, body)
    const status = typeof route.status === 'function' ? route.status(result) : (route.status ?? 200)
    return json(status, result)
  } catch (error) {
    return problemResponse(error)
  }
}
