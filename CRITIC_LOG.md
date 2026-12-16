# Redesign V2 critic log

Each round: build → screenshot the running production build (1440×900, 820×1180, 390×844; full pages) → two independent reviewer agents that did not build the site (visual: A/B/C/E; technical: D/F/G) → fixes → unit, DB and e2e tests → new screenshots.
Severity: H high, M medium, L low. Status: fixed, partly fixed, accepted (with reason), blocked.

## Round 1 (screens in /tmp/r1, build 13:46)

### Visual reviewer (A, B, C, E)
| # | Critic | Sev | Finding | Status |
|---|---|---|---|---|
| 1 | E | H | Terminal preview card clipped at 390px: "Open terminal" cut, Buybacks tab hidden, mini stats truncated | Fixed: header button hidden below 640px, tighter tabs, mini stats no longer truncate |
| 2 | E | H | Activity labels truncate to "Buyb…" on terminal and engine at 390px | Fixed: amount and time columns shrink on mobile, label keeps the room |
| 3 | A/B | H | Docs table of contents still on a near-black panel from the dark theme | Fixed: cream card, coral hover, scroll fade on mobile |
| 4 | A/B | M | Visible gap before "." and "," in display headings | Fixed: `.punc` pulls trailing punctuation in on every display heading |
| 5 | C | M | Hero entrance not staggered (Tailwind delay overridden by the `animation` shorthand) | Fixed: delay moved to a `--d` variable inside the shorthand |
| 6 | C | M | All mascots breathe/squish in lockstep; coins too close together to read as travelling | Fixed: per-mascot negative delays; wider connectors, two coins on an arc |
| 7 | A | M | "Deploy capital" mascot coin smeared pink; Engine hero used the weakest mascot | Fixed: coin face restored from the source art; Engine hero uses the coin-hugging mascot |
| 8 | B | M | Token page: ~1000px empty under the chart | Fixed: transaction history moved under the chart |
| 9 | B | M | Transactions table: dead space between trader and link | Fixed: flex row, link follows the trader column |
| 10 | E | M | Mobile amounts wrap; chart axis labels shrink to ~6px; odd "Operating costs" card | Fixed: nowrap amounts, chart labels are HTML at 12px, last odd card spans both columns |
| 11 | B | L | Token history cards wrap amounts and dates | Fixed: amount above date |
| 12 | A | L | How It Works steps not in cards like the mockup | Fixed: soft blush cards |
| 13 | B | L | Explore: 0.00% shown green; orphan word; placeholder clipped; filters clipped with no hint | Fixed: neutral 0%, balanced text, shorter placeholder, scroll fade |
| 14 | A | L | Launch: no rocket mascot; native "No file chosen"; raster coins in feature strip | Accepted: no rocket artwork was supplied (listed as a limitation); file input kept native for accessibility, styled |
| 15 | E | L | 820px: oversized hero mascot, hamburger although the pill nav fits | Fixed: mascot capped at 340px from 768px; pill nav from 768px |
| 16 | C | L | Engine cycle highlight hard-cuts between steps | Fixed: ~250ms cross-fade (see F-2) |
| 17 | B | L | "Last 7 days" label over 3 days of data | Fixed: label reads "Since Dec 12" until seven days exist |

### Technical reviewer (D, F, G)
No high-severity findings. Verified: all routes and internal links return 200, no console errors, all tabs/filters/timeframes/wizard paths work, wallet modal opens without sending a prepare request, CLS ≤ 0.0054, launch FormData identical to `main`, no API/blockchain/treasury/engine/config files changed, new SQL parameterized and network-scoped, no secrets in client bundles, security headers present.
| # | Critic | Sev | Finding | Status |
|---|---|---|---|---|
| F-1 | F | M | Coin animation used `offset-distance` (not composited): ~10% main-thread time idle on home | Fixed: transform/opacity keyframes; all idle loops pause off screen (`MotionPause`) |
| F-2 | F | M | Engine cycle animated background/box-shadow/border/color forever | Fixed: highlight is an overlay animating opacity only |
| F-3 | F | L | Mascot files 2–4× their display size (~480 KB on home) | Fixed: re-exported at 560px (49–73 KB), coin 64px (2 KB), small header mascot 28 KB |
| G-4 | G/D | L | Chart counted only LAUNCHED/REGISTERED tokens; headline treasury counts all on the network | Fixed: same token set in both queries |
| F-5 | F | L | JS size not comparable with `main` (no main build) | Accepted: JS dependencies unchanged by the redesign; per-route sizes recorded in the report |

### Found by me while fixing
- The launch wizard's Continue on step 2 re-rendered into the submit button mid-click and opened the wallet modal unprompted. Fixed (distinct buttons + preventDefault); covered by e2e.
- Reveal-on-scroll content would stay hidden without JavaScript. Fixed: hidden only when a `js` class is set.
- My capture script scrolled too fast under smooth scrolling, so full-page shots showed blank sections. Fixed the script (instant scroll); the site was not at fault.

Tests after round 1 fixes: unit 114/114, DB 14/14, e2e 68/68 (production build).

## Round 2 (screens in /tmp/r2, build after round-1 fixes)

### Visual reviewer: verification of round 1
Verified fixed by the reviewer: 2, 3, 5, 6, 7, 8, 10, 11, 12, 13, 15, 16, 17. Partly fixed: 1 (tabs and mini stats still tight at 390px), 4 (comma gap in "Risk controls,"), 9 (terminal-width transactions table still had a gap).

### Visual reviewer: new findings
| # | Critic | Sev | Finding | Status |
|---|---|---|---|---|
| N1 | E | M | Preview card at 390: last tab cut, mini-stat labels truncated (also "Capital deploy…" at 1440) | Fixed: tabs become a 2×2 grid on phones; labels shortened (Fees collected, Deployed, Uptime 24h); icons only at xl |
| N2 | A/B | M | Engine: coin stack clipped by the treasury card edges | Fixed: sits inside the card padding |
| N3 | E | M | How It Works at 820: three narrow columns, titles wrap | Fixed: below 1024px each step is a horizontal card (mascot left, text right); arrows only at 1024px+ |
| N4 | C/B | M | Engine cycle: number disappears on the active coral circle | Fixed: white number on the active state |
| N5 | E | M | Token page at 390: Trade box ~1500px down, after all transactions | Fixed: phone order is chart, trade and treasury, then history |
| N6 | B | L | "Engine activity" title and stale note wrap awkwardly | Fixed: title no-wrap, status wraps to its own line |
| N7 | B | L | "Buyback" marker label collides with candles and price scale | Fixed: unlabeled arrows plus a legend under the chart |
| N8 | E | L | Native file input reads "N…sen" at 390 | Fixed: own "Choose image" button and file-name text; input stays keyboard and screen-reader accessible |
| N9 | B | L | Explore: large empty area with one token | Fixed: short note with a launch link when fewer than 6 tokens |
| N10 | B | L | Inconsistent heading punctuation | Fixed: sentence headlines end with a period, label headings don't ("Check it yourself." now has one) |
| N11 | B | L | Engine: empty right column beside the cycle | Fixed: Latest operations card is sticky |
| — | B | L | Terminal preview caption lowercased "since dec 12" | Fixed |
| — | B | L | Token page ~270px gap beside Engine card | Accepted: depends on live feed lengths; no fixed fill without inventing content |

### Technical reviewer (round 2): verification
F-1 (home idle: ~300 recalcs/0.48s → 35/0.026s; off-screen loops paused, including after client navigation), F-2 (engine idle → 24 recalcs/0.016s), F-3 (measured sizes), G-4 and the wizard auto-submit fix: all verified fixed. Reduced motion: 0 running animations on all 8 pages. No API, transaction, wallet, auth or config files changed across the branch; no secrets in client bundles.

### Technical reviewer (round 2): new findings
| # | Critic | Sev | Finding | Status |
|---|---|---|---|---|
| T1 | G/D | H | `pnpm-lock.yaml` change for the new font package was never committed; a frozen-lockfile install (Vercel) would fail | Fixed: lockfile committed; unused Montserrat/Manrope packages removed |
| T2 | D | M | Wizard: focus fell to `<body>` when changing steps | Fixed: focus moves to a "Step n of 3" heading on every step change (e2e) |
| T3 | D | L | Enter in step 1–2 fields did nothing | Fixed: Enter means Continue on steps 1–2 (e2e) |
| T4 | D | L | Server field errors switched step but didn't focus the field | Fixed: same focus call as client validation |
| T5 | F | L | CLS 0.144 on /docs with reduced motion, from the font swap | Fixed: font loaded via `next/font/local` (same self-hosted file) with generated size-matched fallback |
| T6 | F | L | Prefetched routes preloaded other pages' hero images (168 KB on /docs) | Fixed: no `fetchPriority="high"` on mascots, so prefetch no longer preloads them |
| T7 | G | L | Tablists without arrow-key support | Fixed: roving tabindex with Left/Right/Home/End on preview, explore and timeframe tabs (e2e) |
| T8 | D | L | Mobile menu Esc dropped focus to `<body>` | Fixed: focus returns to the menu button |
| T9 | — | L | QA scripts and tsbuildinfo committed | Fixed: removed from git and ignored |

Tests after round 2 fixes: unit 114/114, DB 14/14, e2e 69/69 (new keyboard test).

## Round 3 (screens in /tmp/r3)

### Visual reviewer
Round-2 items N2, N4–N11 and round-1 item 4 verified fixed. Verdict before fixes: "would not ship until findings 1–4 are fixed" (all width-specific).
| # | Critic | Sev | Finding | Status |
|---|---|---|---|---|
| R1 | E | H | Engine at 1024px: activity labels collapse to one letter | Fixed: activity list sizes itself by its own container width (container queries), label keeps ≥7.5rem |
| R2 | E | H | Launch at 375px: fields wider than the card, right borders clipped | Fixed: fieldsets `min-w-0` (browser default min-content width was the cause), logo row wraps |
| R3 | E | M | Preview tabs cut ("Buyb") at 1024px | Fixed: 2×2 tab grid until 1280px |
| R4 | E | M | Preview mini-stat labels truncated at 375/390 | Fixed: labels Fees / Deployed / Uptime |
| R5 | E | M | Terminal active-tokens engine column cut at 1024, off screen at 375 | Fixed: engine status shows under the ticker below 1280px |
| R6 | B | L | Terminal token cards 3+2 at 1024 | Fixed: 2 columns, then 5 from 1024px |
| R7 | B | L | Transactions table: empty right side at 1440 | Fixed: link column aligned to the row end |
| R8 | B | L | Step titles misaligned at 1024 | Fixed: three-column flow only from 1280px; horizontal cards below |
| R9 | B/A | L | Stale engine described several ways; "This preview is live." beside stale data | Fixed: platform-level label is "Engine not reporting" everywhere; copy now says the preview uses the terminal's data. Per-token "Stale data" kept on purpose: it is a different state (that token's market read is old) |
| R10 | E | L | Token chart's first x-axis label clipped at 390 | Accepted: drawn by the chart library; tracked as follow-up |
| R11 | A | L | No rocket mascot on Launch | Accepted: no artwork supplied (limitation) |

### Technical reviewer
Deployability verified: exported the committed tree, `pnpm install --frozen-lockfile --offline` and a clean `next build` both succeeded. T1–T5, T7–T9 verified fixed. Idle CPU worst case 25 ms/3 s; CLS ≤ 0.006 (0.012 on one page with reduced motion, under threshold); no secrets; FormData and transaction code identical to `main`.
| # | Critic | Sev | Finding | Status |
|---|---|---|---|---|
| T6 | F | L–M | Pages still preloaded other routes' mascots via prefetch; cause was `loading="eager"` (`priority`) | Fixed: `priority` only on the home hero; logo link no longer prefetches home. /docs now loads one 2 KB image (was ~168 KB) |
| N2 | D | L | Chart library attribution link has no accessible name | Accepted: third-party, unchanged from `main`; follow-up |
| T9b | — | L | Ignore rules only in local exclude | Fixed: added to `.gitignore` |

### My verification after round-3 fixes
Measured at 375, 390, 1024 and 1280px on home, how-it-works, engine, terminal and launch: 0 truncated tabs/labels/cells, 0 horizontal overflow, 0 launch fields outside the card. Visual check of the three worst spots (home preview at 1024, engine operations at 1024, launch at 375) attached in /tmp/r3/v-combo.jpg.
Tests: unit 114/114, DB 14/14, e2e 69/69 on the production build.
