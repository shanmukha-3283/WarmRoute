# WarmRoute Design System (`DESIGN.md`)

## Brief
- **Who it is for:** Delhi cold-wave NGO dispatch coordinators, patrol van drivers, field volunteers, and night-shelter wardens.
- **Core action:** Spot vulnerable people outside fast, dispatch the best-fit van to an eligible shelter, and adapt in seconds when beds fill or temperatures drop.
- **Feeling:** Calm, crisp, trustworthy **Civic Control Room** (inspired by Uber Fleet, Rapido Captain, and Linear). Zero purple/blue AI gradients, zero emoji icons.
- **Safety:** Always show `"Decision support only. For emergencies call 112. Synthetic demonstration data only."`

## Design Dials
- **Variance:** `6 / 10` (floating map command center + thumb-friendly mobile bottom nav)
- **Motion:** `4 / 10` (subtle state pulse, route re-plan flash, `prefers-reduced-motion` safe)
- **Density:** `7 / 10` on Dispatch HQ, `4 / 10` on Driver / Volunteer / Shelter field views

## Typography
- **Display:** `Space Grotesk` (headings, KPIs, brand mark)
- **Body / UI:** `Plus Jakarta Sans` (labels, prose, controls)
- **Data / Numeric:** `JetBrains Mono` with `tabular-nums` (counts, ETAs, risk scores, IDs)

## Color Tokens
| Role | Civic Daylight (Light) | Night Ops (Dark) |
|---|---|---|
| Canvas (`--wr-bg`) | `#f3f6fa` | `#09111f` |
| Surface (`--wr-surface-solid`) | `#ffffff` | `#0f1a2d` |
| Muted surface (`--wr-surface-muted`) | `#edf2f7` | `#18263d` |
| Border (`--wr-border`) | `rgba(15,23,42,0.11)` | `rgba(148,163,184,0.20)` |
| Ink (`--wr-ink`) | `#0f172a` | `#f1f5f9` |
| Muted ink (`--wr-ink-muted`) | `#475569` | `#94a3b8` |
| Brand primary (`--wr-primary`) | `#0284c7` (Signal Cobalt) | `#38bdf8` |
| Critical (`--wr-critical`) | `#e11d48` (Beacon Crimson) | `#fb7185` |
| Urgent (`--wr-urgent`) | `#d97706` (Thermal Amber) | `#fbbf24` |
| Safe / Shelter (`--wr-safe`) | `#059669` (Basera Emerald) | `#34d399` |
