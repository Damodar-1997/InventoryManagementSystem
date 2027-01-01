# ADR 0030: An e-mail for each person (phone-only shop)

- Status: accepted
- Date: 2027-01-01

## Context

ADR 0028 gave only the shop Owner a Forgot password code by e-mail, with an address saved and checked in More. Staff
who forgot their password still had to find the Owner and ask for Reset password. ADR 0029 let staff sign in on
their own phone with a Shop code, but the Owner had to pass on the Shop code and user name by hand.

The shop owner asked to type an e-mail when adding a person, so that codes and other e-mails can reach that person.

## Decision

- **Optional e-mail on each user** (`users.email`, schema version 5). The Owner types it in Add user, or on the
  person's page; people may change their own. It syncs to staff phones like the other user columns (the update
  trigger now includes `email`). It is not checked with a code: the reset code only works on the shop phone where it
  was asked for, so a wrong address sends a code that nobody else can use.
- **Forgot password for anyone with an e-mail.** The sign-in screen shows "Staff: forgot your password? Get a code by
  e-mail". The person types their user name; a 6-digit code goes to their address (same rules as ADR 0028: once,
  10 minutes, 5 tries, only on this phone; `emailCode` now also holds the person's id). The new password clears the
  lock and "must change". An unknown user name, a switched-off person and a person without an e-mail get the same
  answer. On a staff phone the change syncs back to the Owner's phone like any user change.
- **Welcome e-mail** when a person with an e-mail is added (and "Send welcome e-mail" on their page): the helper's
  new purpose `welcome`. Fixed words in English, Telugu or Hindi (the Owner's app language), with only checked
  values: the shop's name (letters, numbers, spaces and `& ' ( ) -`, at most 60, no dots so no links), the user name
  (the user-name pattern) and the Shop code (only while a Shop code sign-in is waiting for them, ADR 0029). **Never
  the password**: the Owner still tells it in person.
- The helper's limits stay: 5 e-mails an hour and 10 a day per shop, 10 a day per address.

## Consequences

- Fewer calls to the Owner for forgotten passwords; staff get the Shop code and user name in writing.
- The app owner pastes the new `worker.js` once. Without it the welcome e-mail fails with "The e-mail could not be
  sent"; the person is still added.
- Brevo's free plan (about 300 a day) is shared by all shops; welcome e-mails count too.
