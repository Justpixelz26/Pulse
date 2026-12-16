# DESIGN.md: Pulse web (V2)

Brief-pinned world: warm light DeFi. A cream page, near-white cards and one coral accent, carried by cream-and-coral heart mascots.

- **Color:** page #FAF6F2, card #FFFDFC, raised #F6EEE9, coral surface (blush) #FCE9E4, border #E9E1DB, text #171717, secondary #626262, faint #76706B. Brand coral #FF4848 is for marks, icons, fills and large headline accents only. Coral text uses #C92A2A and filled buttons use #D93636 so both pass 4.5:1. Up #17803F, down #C92A2A, warn #9A6512.
- **Type:** Plus Jakarta Sans, self-hosted (@fontsource-variable). Display 800 at −0.03em, section heads 800 at −0.025em, UI 500–700, tabular numerals for every figure.
- **Shape:** panels 22px radius with a warm two-layer shadow; inner tiles 16px, no shadow; pills and buttons fully round; inputs 14px. Icons sit in 52px blush squares.
- **Nav:** sticky frosted bar; centered segmented pill (How It Works, Engine, Terminal, Explore); coral "Launch Token" button on the right.
- **Mascots** (`components/mascot.tsx`, `public/mascots/*.webp`): recolored from the supplied art with `scripts/mascot-recolor.py` (cream bodies, coral coins and feet, no gold or blue). The supplied mascots' eyes are closed smiling arcs, so "blinking" is a squish every 7s instead.
- **Data honesty:** every figure comes from the database or shows "—" with a state (Prelaunch, Engine running, Not reporting, Unavailable, Simulation). The home and How It Works preview is the live terminal data. The engine cycle highlight is captioned as an illustration.
- **Motion:** one hero entrance; mascots breathe (transform only); coins travel along the flow arrows (desktop); sections reveal once with a 90ms stagger; engine cycle highlight walks the six steps; route content fades up 8px. Reduced motion stops all of it.
- **Copy rules:** never "market support", "stability", or anything implying a price outcome; say buybacks and liquidity, within limits.
