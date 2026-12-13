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


## Integration review: blockers before switching the live wallet

The first server API prototype is a backend primitive, not yet a safe replacement for the existing wallet UI. Source review found these concrete integration constraints:

1. **A debit and a game reward are currently separate operations.** The old exchange flow calls Igro.spend() and then invokes the game's give() callback. Moving only the debit to /api/wallet?a=spend would create a failure window: the server could debit successfully while the game callback fails, or a retry could grant the game currency twice. The future exchange API must validate the game/currency allowlist and record the debit plus a durable, uniquely identified game-credit instruction. The client must acknowledge/apply that instruction idempotently; it must not treat a repeated debit response as a fresh reward.
2. **Spend retries need strict client semantics.** The Lua spend script returns status 2 for a repeated request ID. The API reports duplicate: true and the current balance. A caller must never execute the game give() callback again for a duplicate response. The eventual SDK should expose the duplicate state and have a durable request ID per purchase attempt.
3. **Daily events are not proof.** Daily.ev(key, n) is called from browser game code and its progress is stored in igro_dq. A malicious client can call those functions directly or edit storage. Do not create a server endpoint that accepts {taskId, amount, reward} from the browser and pays server wallet value. Each task needs a server-verifiable event/proof or a deliberately capped, abuse-resistant server policy before it can pay server wallet value.
4. **Referral claim and reward are split.** The referral API can mark a step as claimed while the browser separately applies gifts/crystals. A lost response or modified browser state can leave claim state and reward state inconsistent. The future claim must atomically claim the referral step and write wallet ledger entries, with an idempotent response that can safely be replayed.
5. **Gift delivery is currently local and destructive-first.** wallet.js removes a queued gift before calling the game callback. That avoids duplicate issuance but can lose a gift if the callback throws. Server gifts need a durable pending/acknowledged state and an idempotent game-credit receipt; do not copy the current queue algorithm to the server.
6. **Legacy balance import remains unresolved.** The old balance and used-nonce list are browser-controlled. Do not import them automatically or treat a public legacy ID as ownership proof. Signed donation-code redemption is the only currently designed proof path for adding value to the new server wallet.

### Minimum acceptance tests before browser integration

- Valid signed donation code credits exactly once; the same code replayed from the same or another player never credits again.
- Invalid signature, malformed code, wrong legacy ID, expired/foreign session, and a legacy ID already bound to another profile are rejected without balance changes.
- Two concurrent redeems of one nonce result in exactly one credit and one ledger entry.
- Two concurrent spends cannot overspend; insufficient funds leave balance and ledger unchanged.
- Retrying a spend with the same request ID does not debit again and is explicitly reported as a duplicate; the client does not grant game currency a second time.
- A different request ID performs a distinct spend only when sufficient funds remain.
- Wallet balance and ledger remain consistent after simulated Redis/network failures and client retries.
- All tests run in an isolated Redis namespace/database, never against production player data.

**Current status:** no live wallet UI integration, no local-balance import, no daily/referral payout migration, no production deployment. The Preview build only confirms that Vercel can build the branch; it does not prove the Redis Lua/runtime behavior above.
