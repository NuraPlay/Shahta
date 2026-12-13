# Wallet and rewards migration audit

Branch: `feat/player-core-v1`
Status: investigation only; no wallet/reward behavior changed by this audit.

## Existing contracts verified in source

### Crystal wallet (`wallet.js`)
- The current wallet is stored in localStorage key `igroteka_pay`.
- The legacy public player identifier is generated locally and is not an authenticated identity.
- `Igro.credit(amount, nonce)` checks the nonce only in the local `used` array. It does not contact a server.
- `Igro.bonus(amount, nonce)` is also local-only and uses the same local nonce list.
- `Igro.spend(amount)` decrements a browser-held balance; it is not an authoritative debit.
- Gifts are queued in localStorage key `igro_gifts` and delivered to game currency through the registered game's `give()` callback.

### Manual donations (`donate.html`, `pay-config.js`)
- Donation codes use ECDSA P-256 / SHA-256 signatures over `legacyPlayerId|crystals|nonce`.
- The browser verifies the signature with the public key in `pay-config.js`, then calls local `Igro.credit`.
- The nonce is not registered or consumed by a server. Clearing or editing browser storage can bypass the local replay check.
- The private signing key is held in the author's browser localStorage backup. It must never be sent to the client or committed.
- `PAYCFG.auto` is currently `false`; the repository branch has no `api/donate.js` or provider implementation. The automatic-payment UI is therefore not an active server integration.

### Daily rewards (`daily.js`)
- Task progress, daily completion, streak, freeze tokens, pending crystal rewards, and payout nonce list are localStorage state under `igro_dq`.
- Device time is checked against an HTTP Date header only as a client-side delay; this is not server authorization.
- Daily gift rewards call local `Igro.gift`; streak crystal rewards call local `Igro.bonus`.
- A server migration must compute eligibility and atomically mark each task/streak payout before crediting the wallet.

### Referrals (`invite.js`, `api/friends.js`, `api/ref.js`)
- The current friends API tracks referral counts and claimed steps in Redis, but the actual reward is applied by browser code through `Igro.gift` / `Igro.bonus`.
- A cleared or modified local `igro_fr` state can make client-side reward application repeat even when the server claim step is already marked.
- Legacy farm referrals use separate `ref:*` keys and an older client secret / public ID scheme. Do not merge or rename these keys during migration.

### Rankings (`api/rank.js`, `api/mrank.js`)
- Rankings are keyed by legacy public player IDs and have separate namespaces (`rank:*` and `mrank:*`).
- Keep existing sorted sets and names intact. A player UUID mapping should be additive and must not rewrite ranking IDs until a deliberate backfill is designed.

## Critical identity limitation

The legacy wallet ID is generated in the browser and displayed publicly. It is not proof of ownership. A server endpoint must not treat possession of that ID as authentication, and must not allow a client to submit an arbitrary balance, credit amount, daily reward, or referral reward.

A safe transition needs an explicit, one-time migration binding between the authenticated anonymous player session and the legacy wallet identity. Because the current legacy ID is public and the old wallet has no server-verifiable ownership proof, silently importing arbitrary local balances would let a user claim another player's legacy ID or forge a balance. Preserve legacy local balances until a defensible migration proof / user-facing reconciliation policy exists.

## Required server-authoritative design

1. Use the existing HttpOnly player session cookie to identify the player UUID. Never accept a player UUID from request JSON as identity.
2. Store a wallet balance and append-only ledger under the player UUID. Every ledger operation must have a server-generated or server-verified idempotency key.
3. Implement atomic Redis Lua operations for credit/debit: reject duplicate operation IDs, reject insufficient funds, update balance and ledger together.
4. Manual donation redemption must verify ECDSA P-256 signatures on the server using only the public key, validate the signed payload, and atomically consume the nonce globally before crediting the authenticated player's wallet. Never trust browser-only verification.
5. Do not enable automated payments until provider credentials, server-side payment verification, webhook/status idempotency, and an isolated test account are configured.
6. Move daily eligibility, server date, streak transitions, and one-time reward claims to server actions. Do not accept client-computed reward amounts.
7. Move referral reward eligibility and payout into the same atomic wallet ledger transaction. Existing referral counts/keys remain readable and are not reset.
8. Keep rankings separate from wallet balances. Add UUID mapping only after ownership binding and preserve current public ranking records.
9. Build and test against an isolated Redis namespace/database. Do not run destructive or synthetic wallet tests against the currently configured shared Redis.
10. Roll out behind a feature flag, compare read-only legacy and cloud balances, then enable writes only after reconciliation and rollback procedures are proven.

## Safe scope of current Player Core v1

Anonymous profiles, recovery codes, and cloud game saves are implemented separately. They do not yet migrate wallet balances, purchases, gifts, daily rewards, referral payouts, or ranking identities. This separation is intentional and must remain explicit in product copy until the wallet migration is complete.


## Server wallet API prototype (not yet wired into the browser wallet)

Added `api/wallet.js` on the feature branch:
- Authenticates through the existing HttpOnly `igro_player_v1` session; never trusts a client-supplied player UUID.
- `POST /api/wallet?a=me`: reads the server ledger balance.
- `POST /api/wallet?a=redeem`: verifies the existing ORDA ECDSA P-256 / SHA-256 code on the server, then atomically binds the legacy ID to the current player, consumes the signed nonce globally, credits the balance, and writes the ledger record in one Redis Lua operation.
- `POST /api/wallet?a=spend`: atomically checks funds, debits the balance, records the operation ID, and makes retries idempotent.
- Donation public key can be overridden by `DONATION_PUBLIC_KEY`; the currently published public key is used as a fallback. No private signing key is stored or required by the server.
- Redemption is rate-limited per authenticated profile.

Important rollout boundary:
- Existing `wallet.js`, `donate.html`, `daily.js`, and `invite.js` are deliberately unchanged. The existing browser wallet is still the live UI and this new API is not yet connected to it.
- This endpoint does not import local balances, purchases, gifts, streaks, or referral rewards. It does not enable automatic payments.
- The first successful signed-code redemption binds that legacy wallet ID to one player profile. If a code is lost, already redeemed, or the legacy ID was previously bound, support/recovery policy is needed; do not bypass the binding.
- Redis Lua atomicity is implemented in the endpoint, but runtime tests against an isolated Redis namespace are still required before enabling the browser integration or deploying to Production.
