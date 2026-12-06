---
name: Auralis AI
description: Forex signals with every level checked; the working product shown on one colour field from the logo.
colors:
  field-cyan: "#33c9ef"
  field-periwinkle: "#5f7cf2"
  field-violet: "#7d5cf0"
  field-lilac: "#b9adff"
  ground: "#f7f8fc"
  surface: "#ffffff"
  surface-2: "#f1f3f9"
  surface-3: "#e8ebf4"
  ink: "#0d1330"
  ink-2: "#454d6b"
  ink-3: "#5c6484"
  line: "#e3e6f0"
  line-strong: "#c9cee0"
  link: "#3346d3"
  button-hover: "#222a52"
  buy: "#0c7a4c"
  buy-bg: "#e4f5ec"
  sell: "#c2321f"
  sell-bg: "#fbe9e6"
  warn: "#8a5a00"
  warn-bg: "#fff4d6"
  dark-ground: "#0a0f24"
  dark-surface: "#111831"
  dark-surface-2: "#161f3d"
  dark-surface-3: "#1d2749"
  dark-ink: "#f2f4fb"
  dark-ink-2: "#b6bdd5"
  dark-ink-3: "#959dbb"
  dark-line: "#222b4b"
  dark-line-strong: "#323d63"
  dark-link: "#9aabff"
  dark-button-hover: "#d9def0"
  dark-buy: "#45d99a"
  dark-sell: "#ff8070"
  dark-warn: "#ffc95c"
typography:
  display:
    fontFamily: "Geist, system-ui, sans-serif"
    fontSize: "clamp(2.5rem, 5.2vw, 4.75rem)"
    fontWeight: 640
    lineHeight: 1.02
    letterSpacing: "-0.04em"
  headline:
    fontFamily: "Geist, system-ui, sans-serif"
    fontSize: "clamp(1.9rem, 3.4vw, 3rem)"
    fontWeight: 640
    lineHeight: 1.1
    letterSpacing: "-0.035em"
  title:
    fontFamily: "Geist, system-ui, sans-serif"
    fontSize: "1.25rem"
    fontWeight: 640
    lineHeight: 1.3
    letterSpacing: "-0.015em"
  lede:
    fontFamily: "Geist, system-ui, sans-serif"
    fontSize: "clamp(1.1rem, 1.5vw, 1.25rem)"
    fontWeight: 400
    lineHeight: 1.55
  body:
    fontFamily: "Geist, system-ui, sans-serif"
    fontSize: "1.0625rem"
    fontWeight: 400
    lineHeight: 1.6
  label:
    fontFamily: "Geist, system-ui, sans-serif"
    fontSize: "0.875rem"
    fontWeight: 560
    lineHeight: 1.4
  numeric:
    fontFamily: "Geist Mono, ui-monospace, monospace"
    fontSize: "1.0625rem"
    fontWeight: 560
    letterSpacing: "-0.01em"
    fontFeature: "tnum"
rounded:
  sm: "8px"
  md: "12px"
  lg: "18px"
  xl: "28px"
  pill: "999px"
spacing:
  s-1: "4px"
  s-2: "8px"
  s-3: "12px"
  s-4: "16px"
  s-5: "24px"
  s-6: "32px"
  s-7: "48px"
  s-8: "64px"
  s-9: "96px"
  s-10: "128px"
  page: "1200px"
  gutter: "clamp(20px, 4vw, 48px)"
components:
  button-primary:
    backgroundColor: "{colors.ink}"
    textColor: "{colors.surface}"
    rounded: "{rounded.pill}"
    padding: "0 24px"
    height: "44px"
  button-primary-hover:
    backgroundColor: "{colors.button-hover}"
  button-primary-large:
    backgroundColor: "{colors.ink}"
    textColor: "{colors.surface}"
    rounded: "{rounded.pill}"
    padding: "0 32px"
    height: "52px"
  button-secondary:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.ink}"
    rounded: "{rounded.pill}"
    padding: "0 24px"
    height: "44px"
  button-ghost:
    backgroundColor: "transparent"
    textColor: "{colors.ink-2}"
    rounded: "{rounded.pill}"
    padding: "0 12px"
    height: "44px"
  button-ghost-hover:
    backgroundColor: "{colors.surface-2}"
    textColor: "{colors.ink}"
  button-danger:
    backgroundColor: "{colors.sell}"
    textColor: "{colors.surface}"
    rounded: "{rounded.pill}"
    padding: "0 24px"
    height: "44px"
  input:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.ink}"
    rounded: "{rounded.md}"
    padding: "0 16px"
    height: "46px"
  pill:
    backgroundColor: "{colors.surface-2}"
    textColor: "{colors.ink-2}"
    typography: "{typography.label}"
    rounded: "{rounded.pill}"
    padding: "3px 10px"
  badge-buy:
    backgroundColor: "{colors.buy-bg}"
    textColor: "{colors.buy}"
    padding: "2px 8px"
  badge-sell:
    backgroundColor: "{colors.sell-bg}"
    textColor: "{colors.sell}"
    padding: "2px 8px"
  card:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.ink}"
    rounded: "{rounded.lg}"
    padding: "32px"
  product-window:
    backgroundColor: "{colors.surface}"
    rounded: "{rounded.lg}"
  colour-field:
    backgroundColor: "{colors.field-periwinkle}"
    rounded: "{rounded.xl}"
  nav-link:
    textColor: "{colors.ink-2}"
    rounded: "{rounded.pill}"
    padding: "8px 12px"
  nav-link-hover:
    backgroundColor: "{colors.surface-2}"
    textColor: "{colors.ink}"
---

# Design System: Auralis AI

## Overview

**Creative North Star: "Aurora"**

The product proves itself. Real product surfaces (the dashboard window, a signal's levels, the SMS as it lands) sit on one large rounded colour field taken from the Auralis logo, cyan through periwinkle to violet. Around that field everything is quiet: a cool near-white ground (or deep navy in dark), navy ink, hairline borders, soft layered shadow under white surfaces, and pill-shaped buttons in solid ink. The field gives the page its colour; the interface itself stays neutral.

The register is a calm premium fintech, closer to a payments company than a trading terminal. Density is generous on marketing pages (sections 96 to 160px apart) and comfortable in the dashboard. Numbers are always the point: prices are set in Geist Mono with tabular figures so levels line up and read at a glance. Colour carries meaning only in two places: BUY green and SELL red as semantic labels and levels, and the field as the page's single atmospheric moment.

Both themes are first-class. Light is the default; dark swaps every token under `[data-theme='dark']`, including a deeper field, a lighter link, an inverted button (white pill, navy text), heavier shadows and a re-tinted select chevron.

**Key Characteristics:**
- One cyan to violet field per page, behind product surfaces only.
- Ink-solid pill buttons; no coloured or gradient buttons.
- White product surfaces with soft, layered navy-tinted shadow and 1px hairlines.
- Geist for words, Geist Mono with tabular numerals for market prices.
- Green and red reserved for BUY/SELL, take profit/stop loss and success/error.
- Light and dark themes from the same token names.

## Colors

A cool, near-monochrome navy system with one borrowed aurora of colour and two semantic signals.

### Primary
- **Aurora Field** (cyan `field-cyan` to periwinkle `field-periwinkle` to violet `field-violet`, fading to `field-lilac`): a radial gradient (`radial-gradient(120% 95% at 18% 8%, ...)`) used as one large rounded field per page: behind the hero dashboard on home, behind the plan cards on pricing, behind the contact form on enterprise, and as the sticky art panel on signup and login. In dark the stops deepen (#1c9fcc, #4458d8, #6440d6, #8b78f0). It is never applied to text, buttons, icons or borders.

### Neutral
- **Cool Paper** (`ground`): the page ground in light. Dark: **Midnight Navy** (`dark-ground`).
- **Surface White** (`surface`): cards, product windows, inputs, dialogs, secondary buttons.
- **Mist** (`surface-2`) and **Haze** (`surface-3`): hover fills, sidebars, window chrome, table heads, selected rows, the confidence bar track.
- **Deep Navy Ink** (`ink`): headings, body text, primary button fill, the confidence bar fill, selected choice border.
- **Slate Ink** (`ink-2`): ledes, secondary copy, nav links. **Muted Slate** (`ink-3`): hints, timestamps, footnotes, placeholders (still AA on the ground).
- **Hairline** (`line`) and **Strong Hairline** (`line-strong`): dividers and card borders; input, secondary button and choice borders.
- **Signal Blue** (`link`): text links and the focus ring. Dark uses `dark-link`.

### Semantic
- **Buy Green** (`buy` on `buy-bg`): BUY badge, take profit, success notes, the live dot, check icons, switch on.
- **Sell Red** (`sell` on `sell-bg`): SELL badge, stop loss, form errors, invalid inputs, danger button, error toast.
- **Amber** (`warn` on `warn-bg`): warnings only.

### Named Rules
**The One Field Rule.** The aurora gradient appears once per page, as a large rounded field behind product surfaces. A second field, a gradient button, gradient text or a gradient border breaks the system.

**The Semantic Colour Rule.** Green and red mean BUY/SELL, take profit/stop loss, success/error. They are never decoration.

**The Theme Pair Rule.** Every colour is a token with a dark counterpart; never hard-code a light-only value in a component.

## Typography

**Display Font:** Geist (with system-ui, sans-serif)
**Body Font:** Geist
**Label/Mono Font:** Geist Mono (with ui-monospace), for prices and clock times only

**Character:** One neo-grotesque at tight negative tracking for confident, compact headlines, paired with its mono sibling so price levels align like a terminal without looking like one.

### Hierarchy
- **Display** (640, clamp(2.5rem, 5.2vw, 4.75rem), 1.02, -0.04em): the one page H1. Inner pages use a smaller clamp(2.25rem, 4.4vw, 3.75rem) capped at 18ch.
- **Headline** (640, clamp(1.9rem, 3.4vw, 3rem), 1.1, -0.035em): section H2s, capped near 16 to 20ch.
- **Title** (640, 1.25rem, 1.3, -0.015em): H3s, dialog titles, timeline steps.
- **Lede** (400, clamp(1.1rem, 1.5vw, 1.25rem), 1.55, `ink-2`): one short paragraph under a heading, max 34em.
- **Body** (400, 1.0625rem, 1.6): running text; prose (legal, guide) capped at 70ch.
- **Label** (560, 0.875rem): field labels, legends, footer column heads; hints and meta at 0.8125rem in `ink-3`.
- **Numeric** (Geist Mono, tabular-nums, -0.01em): entry, stop loss, take profit, risk:reward, pip values, `:05`-style clock times.

### Named Rules
**The Mono Means Market Rule.** Geist Mono is for market numbers only. Plan prices (GHS 299) are read as money, not data: they stay in Geist with tabular figures.

**The Sentence Case Rule.** Headings, labels and buttons are sentence case at normal or negative tracking. No uppercase tracked labels above headings.

## Layout

Content sits in a centred 1200px page with a fluid gutter (clamp(20px, 4vw, 48px)). Spacing follows a 4px-based scale from 4 to 128px. Marketing sections are separated by clamp(96px, 11vw, 160px); section heads leave 48px before content. One full-bleed white band with hairline top and bottom marks the "how it's made" timeline.

The home hero splits at the centre: copy on the left, capped 40px short of the field; the field runs from 50% to the right edge and past the fold, rounded only on its left corners, carrying the dashboard window bleeding off the edge and the SMS card overlapping the field's left edge. Below 1180px the field moves under the copy; below 760px the window and SMS card stack.

Grids are asymmetric two-column (0.9fr/1.1fr, 0.8fr/1.2fr) collapsing to one column near 980px. Lists of facts use hairline-topped rows (definition grids, timeline rows, channel columns divided by vertical hairlines) rather than boxed cards. The header is sticky, 68px, translucent ground with blur, gaining a hairline only once scrolled; under 900px nav collapses to a menu. Auth pages pair the form with a sticky full-height field panel. The dashboard uses a sidebar that becomes a top bar plus fixed bottom tab bar under 900px; toasts lift above that tab bar. Product windows use container queries: under 760px container width the sidebar folds to a 48px icon rail; under 520px only the detail shows.

## Elevation & Depth

Hybrid: surfaces are tonal (ground, surface, surface-2, surface-3) and outlined with hairlines; shadow is reserved for things that float: product windows, the SMS card, dialogs, the featured plan, toasts. Shadows are soft, layered and tinted with navy ink in light; in dark they become deeper black shadows. Blur is used for the sticky header, the mobile tab bar, the SMS card and the dialog backdrop.

### Shadow Vocabulary
- **Rest** (`--shadow-sm`: `0 1px 2px rgba(13,19,48,.06), 0 2px 6px -2px rgba(13,19,48,.08)`): primary button, selected sidebar item.
- **Lifted** (`--shadow-md`: `0 2px 4px rgba(13,19,48,.04), 0 12px 28px -10px rgba(13,19,48,.18)`): featured plan, anatomy card, email/SMS previews, toasts.
- **Floating** (`--shadow-lg`: `0 4px 8px rgba(13,19,48,.04), 0 40px 80px -24px rgba(13,19,48,.38)`): product windows on the field, the hero SMS card, dialogs.

### Named Rules
**The Float Only On Purpose Rule.** Plain content cards are flat with a hairline; shadow means the surface is a product object or overlay.

## Shapes

Soft, consistent rounding. Interactive controls are full pills (999px): buttons, nav links, icon buttons, status pills, reason chips. Containers step up with size: inputs, choices, notes and toasts at 12px; cards, plan cards, product windows and dialogs at 18px; the colour field and broker band at 28px. Small direction badges and pair tags use 6px. The home hero field is rounded on its left side only, because it bleeds off the right edge. Borders are always 1px hairlines; a selected choice adds a 1px inset ink ring for a 2px total.

## Components

### Buttons
Solid, calm, unmistakable.
- **Shape:** full pill (999px), 44px tall (52px large), 15px label at weight 560.
- **Primary:** ink fill with white label (dark: white fill, navy label), rest shadow; hover darkens to `button-hover`.
- **Secondary:** surface fill, strong hairline border, ink label; hover darkens the border to `ink-3`.
- **Ghost:** transparent, `ink-2` label; hover fills `surface-2`.
- **Danger:** sell red fill; white label in light, near-black label in dark.
- **States:** press nudges down 1px; disabled 55% opacity; loading shows a 16px currentColor spinner. Transitions 160ms on the shared ease-out.

### Chips
- **Status pill:** `surface-2` fill, `ink-2` label, 0.8125rem; the live variant adds a 7px buy-green dot.
- **Direction badge:** BUY/SELL, 0.75rem weight 650, green or red on its tint, 6px radius.
- **Reason chip:** outlined pill with a strong hairline, 0.75rem.

### Cards / Containers
- **Corner Style:** 18px.
- **Background:** surface.
- **Shadow Strategy:** flat with hairline by default; Lifted or Floating per Elevation.
- **Border:** 1px `line`; the featured (Premium) plan uses an ink border plus Lifted shadow.
- **Internal Padding:** 32px (clamp(20px, 3vw, 32px) on dense cards).

### Inputs / Fields
- **Style:** surface fill, 1px strong hairline, 12px radius, 46px tall, 16px text; label above at 0.875rem/560, hint below in `ink-3`.
- **Select:** native appearance removed, themed chevron drawn from the `--chevron` token (re-tinted per theme), 40px right padding.
- **Focus:** border becomes the focus blue with a 3px 22% focus-colour halo.
- **Error:** sell-red border; form errors as a sell-tinted note block. Success notes use the buy tint.
- **Choice rows:** radio cards with strong hairline; checked gets an ink border and inset ring.

### Navigation
- **Header:** brand (30px logo, 650 weight), pill links in `ink-2` with `surface-2` hover, current page in ink at 560; theme toggle as a 40px round icon button; Log in ghost, Start free primary.
- **Mobile:** menu button opens a full-width list of hairline-divided links with a block button.
- **Dashboard:** sidebar on desktop; under 900px a translucent, blurred bottom tab bar of three items, current in ink.
- **Footer:** four-column grid of sentence-case column heads and `ink-2` links, closed by the risk disclaimer at 80ch.

### Product Window (signature)
A replica of the dashboard used on marketing pages: surface window with 18px radius, Floating shadow, 36px chrome bar with three dots and a URL, sidebar / signal list / detail panel. Rows switch the detail on hover or press. The levels grid is a 2x2 hairline-gapped block (1px `line` gaps) with mono numbers, stop loss in red and take profit in green, then a 6px ink confidence bar and reason chips.

### SMS Card (signature)
A 320px card, 20px radius, translucent surface with 16px blur, hairline and Floating shadow, sender "AuralisAI" with a small ink icon tile, the signal text at 0.875rem. It overlaps the field's edge and arrives with a short slide-up.

### Dialog and Toast
Native dialog, 480px max, 18px radius, Floating shadow, blurred navy backdrop, footer actions on `surface-2` above a hairline; enters with an 8px rise and 0.98 scale over 260ms. Toasts are inverted (ink fill, ground text), 12px radius, bottom-centred.

### Motion
One shared easing, `cubic-bezier(0.16, 1, 0.3, 1)`. State changes run 140 to 200ms. Entrances are orchestrated once per page (the hero window rises over 900ms, the SMS card is delivered 650ms later). Theme switches suppress all transitions; reduced motion removes animation entirely.

## Do's and Don'ts

### Do:
- **Do** use the aurora field once per page, large and rounded (28px), behind real product surfaces or a form.
- **Do** keep buttons solid ink pills (white pills in dark); hierarchy comes from primary versus secondary, not colour.
- **Do** set entry, stop loss, take profit and pip values in Geist Mono with tabular numerals.
- **Do** reach every colour, radius, space and shadow through the tokens so dark mode follows automatically.
- **Do** reserve shadow for floating product objects and overlays; separate ordinary content with hairlines.
- **Do** wrap global classes in `:global()` (`.lede`, `.btn`, `.pill`, `.muted`, `.input`) when a CSS Module rule targets them; modules hash local names.
- **Do** keep page copy on the ground, clear of the field (the home hero copy stops 40px short of it); the only text set on the field is one short white line in the auth art panel, with a soft navy text-shadow.

### Don't:
- **Don't** put the gradient on text, buttons, icons or borders, or use it twice on one page.
- **Don't** use green or red for decoration; they mean BUY/SELL and success/error.
- **Don't** add uppercase tracked kickers or eyebrows above headings.
- **Don't** use Geist Mono for prose, labels or plan prices.
- **Don't** introduce hard offset shadows or glow effects; depth is soft and navy-tinted.
- **Don't** fall back to a dark neon chart hero with glowing candlesticks; the product surfaces are the imagery.
