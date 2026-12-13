# Player System v1 — anonymous profile and cloud saves

This branch adds an anonymous player identity and an opt-in migration path for existing browser progress. It uses the project's existing Upstash Redis variables and does not require paid infrastructure.

## What is connected

- `api/player.js` — Vercel API for profile, recovery and allowlisted cloud saves.
- `player.js` — browser client; session credentials remain in an HttpOnly cookie.
- `cloud-save.js` — cloud sync bootstrap, offline queue and readiness gate; each game waits for the initial cloud restore before its game logic starts.
- `mine.html`, `farm.html`, `orda.html`, `spot.html` — sync the existing game save key.
- `quiz.html` — syncs the local quiz name and seen-question history. Live quiz rooms remain peer-to-peer and are not stored as player progress.

## Cloud-save allowlist

The server accepts only these keys, with a 64 KB limit per item:

- `mine_v1`
- `farm_v1`
- `orda_v1`
- `spot_v1`
- `quiz_seen2`
- `quiz_name`

Existing local saves are retained. If a cloud copy exists and there is no locally queued offline change, the cloud copy is restored to localStorage before the game reloads. If a local key is marked dirty, it is uploaded instead. Failed uploads remain queued for the next visit or online event.

## Intentionally not synchronized yet

- `igroteka_pay` and `igro_gifts` — purchased crystals, spending, and gift delivery.
- `igro_dq` — daily tasks, streaks, freezes, and rewards.
- `igro_fr`, `mine_rank`, and other referral/ranking identifiers.
- Music and sound preferences.

These systems can issue or spend valuable rewards. They need server-authoritative ledgers, idempotency, migration and anti-replay rules before cross-device synchronization. Copying their localStorage values to Redis would create an easy rollback/duplication path, so this branch deliberately does not do that.

## API actions

All actions use `POST /api/player?action=<action>` with JSON:

- `init`, `me`, `nickname`, `recovery`, `restore`, `logout`
- `saves` — read the allowlisted cloud snapshots for the signed-in anonymous profile.
- `save` — write one allowlisted snapshot.

Recovery codes are shown once and stored only as SHA-256 hashes. Restore attempts are rate-limited. Session credentials are stored in an HttpOnly, Secure, SameSite=Lax cookie and never in localStorage.

## Redis key space

- `player:v1:profile:<uuid>`
- `player:v1:session:<sha256(cookie)>` (30-day TTL)
- `player:v1:recovery:<sha256(code)>` (365-day TTL)
- `player:v1:restore-rate:<sha256(ip-prefix)>`
- `player:v1:saves:<uuid>` — allowlisted game snapshots and update timestamps.

## Important limitations before production

- This is still a draft branch. Production `main` is untouched.
- Static Preview checks returned the five game pages and profile page successfully; all five game pages include the cloud client and readiness gate.
- Runtime POST API tests and two-device restore tests must pass on Preview before merging. They have not been run because the Preview shares configured Redis resources and creating a test profile would write real data.
- Cloud sync currently uses last-write-wins per save key; it is not a conflict-free merge for simultaneous play on multiple devices.
- XP/levels are profile fields but no XP-awarding system is connected yet.
- Wallet, daily rewards, referrals and rankings are not yet migrated to authoritative server ledgers.
