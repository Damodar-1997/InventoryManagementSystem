# ADR 0023: Fast password checks on the phone (native PBKDF2)

**Status:** Accepted (2026-12-30). Built; not yet tried on real phones.
**Design:** [docs/design/10-phone-only-mode.md §4.3](../design/10-phone-only-mode.md). **Changes:** item 5 of
[ADR 0020](0020-phone-only-mode-and-licence.md) and the lock in [ADR 0022](0022-shop-package.md).

## Context

The owner reported that checking a password in the phone-only app takes too long. Passwords, the recovery code, the
host password and the backup password were hashed with **scrypt in JavaScript** (`@noble/hashes`, N = 2¹⁴, r = 8,
p = 1). Phones run JavaScript on **Hermes, which has no JIT**. Measured on the development PC:

| | With a JIT (Node) | Without a JIT (`node --jitless`, like Hermes) |
|---|---|---|
| scrypt N = 2¹⁴ in JavaScript | 0.3 s | **13 s** |
| PBKDF2-SHA256, 100 000 rounds, in JavaScript | 0.4 s | 21 s |
| PBKDF2-SHA256, 600 000 rounds, native code | 0.4 s | 0.4 s |

A cheap phone is slower still. Backups, the shop package and joining a staff phone used the same scrypt to make their
keys, so they were slow in the same way. Making scrypt weaker would make stolen hashes easier to guess.

## Decision

1. **PBKDF2-HMAC-SHA256 with the phone's own crypto**, in a small local Expo module `mobile/modules/fast-kdf`
   (about 80 lines of Kotlin and Swift, no library, a few KB in the app): Android uses `PBKDF2WithHmacSHA256`
   (BoringSSL), or HMAC-SHA256 written out for passwords that are not plain ASCII and for Android older than 8.0;
   iOS uses CommonCrypto `CCKeyDerivationPBKDF`. It runs off the UI thread.
2. **310 000 rounds** (`PBKDF2_ROUNDS`), about 0.2–0.6 s on a cheap phone. The rounds are saved with each hash
   (`pbkdf2-sha256$<rounds>$<salt>$<hash>`), so they can be raised later.
3. **Checked before trusted.** At start-up `setNativePbkdf2` compares the native answers with known answers (one ASCII
   and one Telugu/Hindi password). A missing module (Expo Go), an error or a wrong answer means it is not used and the
   JavaScript scrypt stays, so a bad build can never make hashes that do not open.
4. **Old hashes move over by themselves.** A scrypt hash still opens; at the next successful sign-in (shop user, host
   unlock, backup) it is saved again as PBKDF2. A PBKDF2 hash is never turned back into scrypt. Where there is no
   native module, PBKDF2 hashes are still checked, in JavaScript (slowly).
5. **Locked files** (backup, shop package, joining a staff phone) use the same fast key with a new header
   `IMSLOCK2.<rounds>`; files with the old `IMSLOCK1` header still open.
6. The "no such user" sign-in path checks against a made-up hash of the same kind (`dummySecretHash`), so the answer's
   speed still does not tell which user names exist.

## Consequences

- Signing in, unlocking the app owner side and checking a backup password take well under a second instead of 10+
  seconds. The first sign-in after the update is still slow once (the old scrypt check), then fast.
- PBKDF2 needs less memory than scrypt, so special hardware guesses it faster; 310 000 rounds and the five-tries lock
  keep that acceptable for passwords that only protect data already on the same phone.
- A backup or package made by this version (`IMSLOCK2`) does not open in an older version of the app: all phones of a
  shop should run the same version (the app is not released yet).
- The native code is first compiled by the EAS cloud build (no Android SDK on the development PC); the self-test (3)
  guards the answers.
