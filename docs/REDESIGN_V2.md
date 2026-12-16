# Pulse Redesign V2: report

Branch `redesign-v2` (production `main` is unchanged at `d4e917c`).

## Preview
- Deployment: https://pulselaunch.fun
- Verified on the preview: pages render the new design; `/api/stats` returns real devnet data (2 tokens, 0.67 SOL treasury, engine reporting, 100% uptime); the engine page shows "Running live" and links 12 operations to Solscan; security headers present.

## What changed
- Warm light design system (DESIGN.md): cream page, white cards, coral accent with text-safe variants, Plus Jakarta Sans via `next/font/local`, pill nav.
- Mascots recolored from the supplied art (cream bodies, coral coins and feet), exported as small WebP files in `public/mascots/`; recolor tool in `scripts/mascot-recolor.py`.
- Pages: Home, How It Works, new `/engine`, Terminal (platform overview + existing token detail), Explore, 3-step Launch wizard, Token page restyle, Docs.
- Data: two new read-only queries (`platformActivity`, `treasuryHistory`), with DB tests. Nothing else in the backend, API, wallet, transaction or auth code changed.
- Motion: one hero entrance, breathing mascots, coins along the flow arrows, scroll reveals, engine cycle highlight. Compositor-only, paused off screen, off with reduced motion.

## Verification
- Tests: unit 114/114, database 14/14, end-to-end 69/69 on the production build (every page at 375/390/430/768/1024/1440, navigation, mobile menu, explore filters, terminal, token page, launch wizard incl. keyboard, reduced motion, API validation, security headers).
- Three critic rounds by independent reviewers, with every finding and its resolution in `CRITIC_LOG.md`.
- Clean install from the committed tree with `pnpm install --frozen-lockfile --offline` and a clean `next build` both succeeded.

## Known limitations
- No rocket mascot artwork was supplied; Launch uses an existing mascot.
- The "Deploy capital" mascot holds the white coin from the source art (re-coloring it cleanly wasn't possible without redrawing).
- The supplied mascots have closed, smiling eyes, so "blinking" is a periodic squish.
- The DeFib recording wasn't supplied; usedefib.com was studied instead.
- The walkthrough video was recorded on local QA data (the preview sits behind Vercel login and this workspace has no internet).
- Real wallet signing wasn't exercised by automated tests; the launch and trade transaction code is unchanged from production.
- Minor follow-ups: the chart library's attribution link has no accessible name; the token chart's first time label can clip at 390px.

## Promote to production (only after approval)
1. Merge `redesign-v2` into `main` (fast-forward or PR). Vercel deploys `main` to production automatically.
2. Check https://pulselaunch.fun: home, /engine, /terminal, /launch, and `/api/health`.

## Rollback
- Fastest: in Vercel, Instant Rollback to deployment `dpl_4ij7a59ecsifDjwJaAqKLZrhuUsR` (commit `d4e917c`, the current production).
- Or in git: `git revert -m 1 <merge commit>` and push `main`.
- No database migration is involved, so rollback needs no data steps.
