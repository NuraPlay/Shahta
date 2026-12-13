# Player System v1 — foundation

This change adds an isolated, opt-in anonymous player profile service. It does not change any game, wallet, daily quest, referral, ranking, or existing localStorage data.

## Files

- \`api/player.js\` — Vercel serverless API backed by the project's existing Upstash Redis integration.
- \`player.js\` — browser client wrapper. It is intentionally not loaded by the existing pages yet.
- \`PLAYER_SYSTEM_V1.md\` — this integration and safety note.

## API actions

All actions use \`POST /api/player?action=<action>\` with JSON.

- \`init\`: return the current anonymous profile or create one.
- \`me\`: read the current profile.
- \`nickname\`: update the profile nickname (2–20 Unicode letters/digits, spaces, underscore, dot or hyphen).
- \`recovery\`: rotate and return a one-time-visible recovery code. The previous code is invalidated.
- \`restore\`: restore the profile on another device using its recovery code.
- \`logout\`: revoke the current browser session.

The API expects the existing Vercel Redis variables:
\`UPSTASH_REDIS_REST_URL\` / \`KV_REST_API_URL\` and
\`UPSTASH_REDIS_REST_TOKEN\` / \`KV_REST_API_TOKEN\`.
No new paid service or environment variable is required.

## Browser usage

Load the client only on a page that needs the profile:

\`\`\`html
<script src="/player.js" defer></script>
\`\`\`

Then:

\`\`\`js
const profile = await Player.init();
console.log(profile.id, profile.nickname);

const updated = await Player.setNickname('Игрок123');
const recovery = await Player.createRecoveryCode();
// Show recovery.code to the player once and ask them to keep it safe.

await Player.restore(recovery.code); // on a different device
\`\`\`

Session credentials are held in an HttpOnly, Secure, SameSite=Lax cookie and are not exposed to page JavaScript or written to localStorage. Recovery codes are stored only as SHA-256 hashes in Redis. Restore attempts are rate-limited by source IP. Responses are not cacheable.

## Redis key space

- \`player:v1:profile:<uuid>\` — profile hash.
- \`player:v1:session:<sha256(cookie)>\` — session-to-profile mapping, 30-day TTL.
- \`player:v1:recovery:<sha256(code)>\` — recovery-to-profile mapping, 365-day TTL.
- \`player:v1:restore-rate:<sha256(ip-prefix)>\` — restore rate limit.

## Important boundaries

- This module is not yet wired into the five games or the site-wide navigation.
- It does not migrate or delete legacy IDs or local saves.
- It does not read, change, or award crystals, XP, achievements, daily tasks, referrals, or game progress.
- It does not merge profiles. Account linking and conflict resolution are future modules.
- A recovery code is a bearer secret. The UI must display it once, explain that anyone with the code can access the profile, and never send it to analytics.
- For production use, verify the Preview deployment and recovery flow before adding the script to live pages.
