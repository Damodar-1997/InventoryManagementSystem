# ADR-0001: Architecture baseline from the approved design

- **Status:** Accepted
- **Date:** 2026-12-26
- **Deciders:** project owner (approved design package with proposed defaults)

## Context

The First Task produced the design package in `docs/design/`. It was approved as-is on 2026-12-26, which also accepts the proposed default for each open question (Q1–Q12 in `docs/design/09-review-risks-questions.md` §5).

## Decision

- Modular monolith, Clean Architecture (`Inventory.API / Application / Domain / Infrastructure / Shared`), one PostgreSQL database with one schema per module.
- Tenant isolation: tenant from the JWT only, EF Core query filters, composite `(tenant_id, id)` foreign keys, and Row-Level Security.
- Request gates in order: authenticated → tenant active → feature enabled → permission.
- Stock: append-only ledger plus locked balance rows, weighted average cost (Q5).
- Defaults accepted: India / GST / INR (Q1); offline over-sell allowed and flagged (Q2); one invoice series per device (Q3); Sales phase before Purchases (Q4); Products is core (Q6); Sales without Inventory allowed (Q7); Super Admin sees tenant metadata only (Q8); self-registration needs approval (Q9).

## Consequences

Each later change to these decisions gets its own ADR that supersedes the relevant point here.
