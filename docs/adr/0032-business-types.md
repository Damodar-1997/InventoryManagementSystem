# ADR 0032: Business types (the words and starting set-up each business gets)

- Status: accepted
- Date: 2027-01-01

## Context

Different kinds of businesses use the app: grocery (kirana) shops, food businesses (restaurants, hotels, bakeries)
and electrical or hardware wholesalers. They keep almost the same data, but use different words. A restaurant has a
**menu** with **menu sections**, not "products" in "categories". A grocery shop sells **items**. A wholesaler bills
**parties**, not "customers". Each also starts with different units (plates, coils, bags) and different groups of
products.

The owner chose:

- the first types: grocery, food and electrical;
- labels plus a starting set-up (units and categories), with the same data for everyone;
- on every side: the website, the phone in server mode, and the phone-only shop;
- only the app owner sets the type: the Super Admin for a server business, the host in the licence for a phone-only shop.

## Decision

1. **Four types.** `general` (today's words, the default), `grocery`, `food`, `electrical`. An unknown or missing value
   is `general`, so older servers, licences and backups keep working. The list is in `packages/shared/src/business.ts`
   and, for the server, in `Inventory.Domain.Tenancy.BusinessTypes`. The two lists must stay the same.
2. **Words through the existing translation step.** Every label already goes through `translate(language, text)`. A
   per-type word list maps an English text to the words that type uses (`'Products' → 'Menu'`). The new English words
   have their own Telugu and Hindi entries in `te.ts` and `hi.ts`, so one list serves all three languages. No screen
   is rewritten. The lists change only the most visible labels (titles, tabs, buttons, fields, empty messages). Longer
   help text keeps the general words.
   - grocery: product → **item**, SKU → **item code**;
   - food: product → **menu item**, Products → **Menu**, category → **menu section**, SKU → **item code**;
   - electrical: customer → **party**, walk-in customer → **cash party**, SKU → **item code** (its products keep the
     word "product"; their existing *Model* field stays as it is).
3. **Where the type comes from.** `/me/context` gives `tenant.businessType`. The phone-only shop puts the licence
   entry's `businessType` into its own context. The web and phone `useT` hooks redraw when the type changes. Signing
   out goes back to `general`.
4. **Starting set-up, only added.** Each type has extra units (grocery BAG; food PLT; electrical COIL, ROLL, BDL) and
   a list of categories. A business gets the units it does not have yet. It gets the categories only while it has no
   category at all. Nothing is ever renamed or removed. The owner renames or switches off what they don't need.
   - Server: a provisioning step when the business is created, and again when the Super Admin changes the type.
   - Phone-only shop: on the owner's phone, the first time it sees a type (`meta.starterApplied`). Staff phones get
     the new units and categories with the next sync.
5. **Who sets it.**
   - Server: `businessType` on *New business*, and `PUT /api/v1/platform/tenants/{id}/business-type`
     (platform.tenants.manage). A change bumps the business's context version, so its users see the new words on
     their next request. Column `platform.tenants.business_type` (check constraint), audit
     `tenant.business_type_changed`.
   - Phone-only shop: a new field in the signed licence entry, set on the host's shop screen (host database version 3,
     kept in host backups). The shop shows it under More → Licence. It cannot change it.

## Consequences

- One change to `translate()` covers every screen, in English, Telugu and Hindi. A test checks that every word in the
  lists has Telugu and Hindi, with the same `{places}`.
- A label not in a word list keeps the general word. Adding one is a line in `business.ts` plus its te/hi words.
- The data model is the same for every type. Type-only features (restaurant tables, kitchen orders, warranty and
  serial numbers for electrical goods) are not part of this decision.
- Category names from the starting set-up are data, in English. The owner may rename them in any language.
