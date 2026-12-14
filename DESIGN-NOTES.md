# Kilko site — design notes (2026-12-14)

Redesign brief from Shem: research Dribbble and Pinterest, pick a proper frontend design, not AI slop. This link goes in a Mozilla Foundation Fellowship LOI, so it must read as a real, considered product.

## References studied

1. **TryCase dark AI QA testing landing page** — https://kage.design/designs/trycase-landing-page
   Borrowed: the core structure. Near-black type-led page, repeating asymmetric grid, oversized left-aligned headlines with the trailing phrase dropped to muted grey, a dense product artifact opposite the headline, monochrome palette with a single green accent reserved for success states and one key phrase, hairline borders and surface-tone bands instead of shadows.
2. **Peanut landing page, Dribbble** — https://dribbble.com/shots/27323528-Peanut-landing-page
   Borrowed: developer-platform restraint. Concise outcome-driven hero, technical artifacts (code/report panels) as the visual, two clear actions, dark theme with accent used only on CTAs and keywords.
3. **QAgent automated AI QA landing page** — https://kage.design/designs/qagent-landing-page
   Borrowed: editorial rhythm for a QA product. Oversized sentence-case headlines, compact letter-spaced mono eyebrows, audit-report panel with numbered/status rows, progressively denser sections, restrained footer. (Kept Kilko's black/green instead of QAgent's ivory/red.)
4. **Linear / Vercel design-system analyses** — https://designcatcher.aryanshtech.com/blog/best-design-systems-for-saas and https://everyonesdesign.pages.dev/companies/linear.app
   Borrowed: discipline. Near-black canvas, white-alpha hairlines for all separators, 4px-based spacing, negative letter-spacing on display type, small mono metadata, colour budgeted like a scarce resource, product UI framed in hairline panels.
5. **Pinterest design system analysis** — https://www.webdesignhot.com/design.md/pinterest/
   Borrowed: single-accent rule. One brand colour carries every primary action and brand moment; everything else is neutral chrome that recedes so the product content carries the page. Applied as: neon green only on primary CTA, status, pass states and one word in the headline.

Deliberately avoided, seen repeatedly in Dribbble AI-SaaS shots: purple/blue gradients, glassmorphism panels, glowing halos, identical rounded cards with emoji icons, fake logo walls, invented metrics and testimonials.

## Design decisions

- **Typography is the design.** Space Grotesk for display (technical, characterful, not Inter-default), Inter for body, JetBrains Mono for eyebrows, labels, form inputs and report data. Three-face system: family contrast creates hierarchy, not colour. Google Fonts is the one external dependency, justified because the type system is the main visual upgrade; system fallbacks are specified for every face.
- **Asymmetric editorial grid.** Hero 7/5 split, headline left, live report panel right. Section heads pair a two-tone headline with a right-aligned lede. Numbered mono eyebrows (01–06) give the page a document rhythm.
- **Two-tone headlines throughout.** First phrase white, second phrase muted grey, one green word in the hero only. This is the signature move from the TryCase reference and replaces gradient text.
- **Hairlines, not cards.** Checks became a ruled table with index numbers and category labels. Steps became three ruled columns. Safety became a ruled list. Depth comes from surface-tone bands (#0a0b0a / #0e100e) and 1px white-alpha borders, never drop shadows or gradients.
- **Sample report as real product UI.** Window chrome bar, mono metadata, status tags (BROKE red, QUIET amber, SKIPPED grey, WORKED green), dashed row separators, verdict strip. Same panel reused small in the hero so visitors see the product before reading about it.
- **Green rationed.** Primary buttons, live-status dot, pass tags, eyebrow rules, one headline word. Everything else neutral. The logo's neon reads as a signal, not a theme wash.
- **Logo demoted.** Previously a 520px centred hero image. Now a 32px nav mark and one framed figure beside the scan form with a mono caption. The product panel is the hero visual.
- **Motion is subtle.** One pulsing status dot, 14px fade-up reveals on scroll, button hover lift. All disabled under prefers-reduced-motion.
- **Copy unchanged in substance.** Every honest claim kept: no instant scans, no user numbers, no testimonials, mailto form flow with the same validation and email wording, early-access turnaround, safety rules, free pricing, en-GB spelling.

## What changed vs previous version

Centred layout → left-aligned asymmetric grid. Giant logo hero → type hero + report panel. Rounded gradient cards → hairline tables and ruled columns. Pill badges and step circles → mono eyebrows and index numbers. System font only → Space Grotesk / Inter / JetBrains Mono. Sample report prose block → product-UI panel with status tags. Sticky blurred nav with pill CTA added. Footer rebuilt with mono base row.

## Preview

Serve the folder and open it: `cd ~/workspace/kilko/site && python3 -m http.server 8000`, then http://localhost:8000. Check at desktop width and at ~390px mobile width; nav links collapse, grids stack, checks table simplifies.
