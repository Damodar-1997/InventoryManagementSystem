# Multi-Tenant Inventory Management System: Architecture & Database Design

**Status:** Draft for review. No application code has been written yet. Implementation starts only after approval, one phase at a time.
**Date:** 2026-12-26

## Contents

| # | Document | First-task items covered |
|---|---|---|
| 01 | [System architecture and module breakdown](01-architecture.md) | 1 Architecture · 2 Modules · repository layout |
| 02 | [Database design and ERD](02-database-design.md) + [initial-schema.sql](schema/initial-schema.sql) | 3 ERD · 4 PostgreSQL schema |
| 03 | [Tenancy, authentication, authorization, feature management](03-tenancy-auth-features.md) | 5 Tenant isolation · 6 Auth design · 7 Feature management · 8 Feature dependencies |
| 04 | [Inventory strategy, purchase and billing workflows](04-inventory-purchase-sales.md) | 9 Stock calculation · 10 Purchase & billing workflows |
| 05 | [Offline synchronization](05-offline-sync.md) | 11 Offline sync architecture |
| 06 | [UI navigation and screens](06-ui-navigation.md) | 12 Navigation & screen structure |
| 07 | [Roadmap and phase dependencies](07-roadmap.md) | 13 Roadmap (+ finance, reports, notifications, backup notes) |
| 08 | [Dependencies and licences](08-dependencies-licenses.md) | 14 Open-source licence list |
| 09 | [Security, scalability, gaps, conflicts, open questions](09-review-risks-questions.md) | 15 Security & scalability + the review the brief asks for |

## Key decisions at a glance

1. **Modular monolith, Clean Architecture, .NET 10 LTS, one PostgreSQL database.** Billing, stock and money commit in one transaction.
2. **Tenant isolation in four layers:** the tenant comes from the JWT only, EF Core global filters, **composite `(tenant_id, id)` foreign keys**, and PostgreSQL **Row-Level Security**.
3. **Every request passes four checks in order:** authenticated → tenant active → feature enabled (with dependencies) → user permission. They run in endpoint filters *and* inside the handlers.
4. **Feature dependencies are data** (AND-of-OR groups), validated on the server, with cascade options and a full history. Disabling a feature removes access only, never data.
5. **Stock = append-only ledger + locked balance rows**, written by a single posting service, with weighted-average cost and COGS stored on each invoice line.
6. **Gap-free GST numbering** per branch and fiscal year, and a **separate series per mobile device** for offline bills.
7. **Offline sync replays commands through the same handlers** as online use, made idempotent by `client_transaction_id`. Conflicts are explicit and resolved by a person, never silently.
8. **Licence traps avoided:** no MediatR, AutoMapper, FluentAssertions, QuestPDF, ImageSharp, EPPlus or Duende. The CI licence gate starts in Phase 0.

## What I need from you

Review the documents, especially **09 §1 (conflicts)** and **09 §5 (open questions Q1–Q12)**. Then either approve as-is (the proposed defaults apply) or send changes. On approval I start **Phase 0 (tooling) → Phase 1 (foundation)**.
