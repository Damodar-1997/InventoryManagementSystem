# ADR 0025: One activation code, phone lock optional

**Status:** Accepted (2026-12-30). Built; not yet tried on real phones.
**Design:** [docs/design/10-phone-only-mode.md §4.1, §5.2](../design/10-phone-only-mode.md).
**Changes:** [ADR 0020](0020-phone-only-mode-and-licence.md) (every licence entry named one phone).

## Context

Starting a phone-only shop took two messages: the shop sent its phone code to the app owner, the owner added the shop
with that code and sent back the activation code, and only then could the shop type it. The owner found this too
hard and asked for a simple set-up with **one code**.

Locking the licence to the first phone that uses the code would need that phone to tell the host which phone it is.
Shop phones can only read the licence gist; only the host can write it, and a server to collect it would cost money.
So the first phone cannot be locked automatically.

## Decision

- **The phone code is optional.** The host adds a shop with just its name (plan and check-in days have defaults). An
  entry with an empty phone code (`phoneCode: ""`) is **not locked to a phone**: its activation code works on any
  phone, at activation and at every check-in (`phoneAllowed()` in `@ims/shared/licence`, used by `activate()` and
  `decideLicence()`).
- **Locking stays possible.** Typing a phone code on the shop's page locks the shop to that phone, exactly as before;
  the shop sees its code under More → Licence. Clearing it unlocks again. The shops list says "Any phone" for an
  unlocked shop.
- **The shop's start screen** asks only for the activation code. The phone's code is shown below it, "only if the app
  owner asks for it".
- **The host's shop page** shows the activation code with **Share** at the top, once the shop is added.
- Entries already in the list keep their phone code, so existing shops stay locked.

## Consequences

- One message from the app owner to the shop, and the shop is running.
- Until the owner locks it, a shop could pass its activation code to someone else, and it would work on that phone
  too. The owner can still switch the shop off, set an end date, or lock it to one phone at any time. The activation
  code stays 100 bits and is treated like a password.
- Older app versions (built before this change) refuse an entry with no phone code ("for another phone"); shops need
  this version or newer.
