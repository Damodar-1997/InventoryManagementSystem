# ADR 0009: Phase 7 notifications: in-app bell, automatic WhatsApp and e-mail to customers, daily summary

- **Status:** Accepted
- **Date:** 2026-12-26
- **Phase:** 7 (notifications)

## Context

Phase 7's second half is notifications. The owner asked for four things: an in-app bell for staff, sending the bill on
WhatsApp, e-mailing the bill to the customer, and a daily sales summary. The rules that matter: a tenant never sees
another tenant's notifications; the feature (NOTIFICATIONS) and permissions are enforced on the server; turning the
feature off deletes nothing; no paid services or SDKs.

## Decision

**Rows per recipient, written in the same transaction.** `sys.notifications` holds one row per user (tenant-owned,
RLS like every tenant table). `NotificationPublisher` picks the recipients when the event happens and adds the rows to
the caller's unit of work, so a bill and its notifications are saved together or not at all. A recipient must be an
active user of the tenant, hold `notifications.view` plus the event's permissions, and reach the event's branch (owner
and manager roles reach every branch; others through their branch assignments). The person who did the action is not
told about it. Nothing is published when NOTIFICATIONS is off or the business has switched that type off.

| Event | Severity | Who (permissions) | Where |
|---|---|---|---|
| New bill, bill cancelled, payment received | info / warning | sales.view + reports.view (owners, managers, accountants: not cashiers) | Invoice and payment services |
| Low stock, out of stock | warning / critical | inventory.view + reports.view | Stock posting: only when this posting crosses the minimum (or reaches zero), and not again while the earlier alert is unread |
| Daily summary | info | sales.view + reports.view, all-branch roles only | `DailySummaryJob`, once a day after the business's chosen time (its own time zone) |
| Stock check difference | critical | inventory.view + reports.view, all-branch roles only | `StockReconciliationJob`, not repeated while the earlier one is unread |
| E-mail not sent | warning | the user who queued it | `EmailOutboxWorker` after the last retry |

The bell reads only the signed-in user's rows (`user_id` from the token): `GET /notifications`, `/unread-count`,
`POST /{id}/read`, `/read-all`. The web app polls the count every 30 seconds; no WebSocket server is needed.

**WhatsApp sent by itself, through each business's own WhatsApp Business number.** The owner first chose free
click-to-chat links (`https://wa.me/...`, the cashier presses Send), then asked for no redirection: "if the WhatsApp
number or e-mail is entered, just send it". Messages that go out with no person pressing Send are only possible through
Meta's official WhatsApp Cloud API, so:

- Each business connects its own number in Business Settings → WhatsApp: the Phone number ID, a permanent access token
  (encrypted with Data Protection, never returned or audited), and the names of its approved templates. Meta requires
  an approved template for every message a business starts, and **Meta bills the business per message**. The app has
  no Meta account and no SDK: one HTTPS call (`POST graph.facebook.com/{version}/{phone-number-id}/messages`) with the
  business's token. The Graph address and version come from server configuration (`WhatsApp:BaseUrl`,
  `WhatsApp:ApiVersion`), never from a business's settings.
- Templates and their values, in order. Bill (required): customer, business, bill number, total, amount due.
  Receipt (optional): customer, business, amount, receipt number, balance due. Reminder (optional): customer,
  business, amount due. Values are fixed when the message is queued (a receipt keeps the balance of that moment).
- **By themselves:** a bill when it is saved and its mobile number (the customer's, or the walk-in number typed on the
  bill) is an Indian mobile number; a receipt when a payment is received and a receipt template is set. Both are
  notification settings, on by default, and do nothing until WhatsApp is connected. Both are queued in the sale's or
  payment's own transaction (`sys.outbound_whatsapp`, RLS like every tenant table) and sent by `WhatsAppOutboxWorker`.
- **By hand:** "WhatsApp" on a bill sends it to its number or another one; "Remind on WhatsApp" on a customer with
  dues sends the reminder. Nothing opens on the screen.
- Retries like e-mail (1 min, 5 min, 15 min, 1 h; five tries). A rejected token, a missing template or a number not
  on WhatsApp fails at once, with the reason shown on the bill and a notification to the user who sent it (the cashier,
  for a bill sent by itself). "Sent" means Meta accepted the message: delivery receipts need a public webhook, which
  the app does not have yet.
- Without a connection, the WhatsApp buttons keep the free click-to-chat links, which end with the business's own
  closing line (Business Settings → Billing).

**E-mail through the business's own mailbox.** Each business saves an SMTP mailbox (Gmail/Outlook with an app
password, Zoho, its host) in Business Settings. The password is encrypted with ASP.NET Core Data Protection
(`DataProtection:KeysPath` keeps keys across restarts) and is never returned or written to the audit log. E-mails go
into `sys.outbound_emails` (an outbox) in the request's transaction; `EmailOutboxWorker` sends them with MailKit (MIT)
and retries transient failures (1 min, 5 min, 15 min, 1 h; five tries). Rejected credentials or addresses fail at once.
The bill is rendered when it is sent, from the stored invoice. Hosts on private, loopback or link-local addresses are
refused unless `Email:AllowPrivateHosts` is set, so a mailbox setting cannot be used to reach internal services. In
development and tests `Email:PickupDirectory` writes `.eml` files instead of sending. "E-mail every bill automatically" is a
notification setting, on by default; a walk-in customer's e-mail typed on the bill is used for it (it is not stored on
the bill).

**Settings.** `notifications` and `email` are JSON tenant settings, like `sales.billing`. Changing them needs
`notifications.settings.manage` and `settings.manage` respectively, and is audited.

## Consequences

- No SMS: Indian SMS needs DLT registration and a paid gateway. It can be added as another outbox channel later.
- Push notifications for the mobile app are not built yet (Expo push is free, but the app has no notification screen).
- Notification rows are kept; a clean-up of old read rows can be added if the table grows.
