# Kilko

**Let it click. Find what breaks.**

Kilko is a free QA clickthrough service for indie makers, small agencies and
small organisations who cannot afford a QA team. Send a website URL and Kilko
clicks through it like a first-time user, then emails back a plain-language
report of what broke.

Scan requests: **kilko.scans@gmail.com**

## How scans work

1. A visitor requests a scan on the website (URL + report email). The form
   prepares a scan-request email in their own email app; nothing is submitted
   until they press send.
2. The scan is run with the Kilko QA clickthrough engine, which visits public
   pages, follows links, presses buttons and fills forms with fake test data.
3. The report is emailed back: what broke, what gave no visible response, what
   was skipped for safety, what was not interactable, and what worked.

Scans are run for requesters during early access; this is not an instant
automated service, and the website says so.

## What it checks

- Buttons and links, pressed and observed for a visible response
- Forms, filled with fake test data (for example Test User, test@example.com)
- Console errors and page errors
- Failed network requests
- Unresponsive elements (reported separately from real breakage)
- Hidden and disabled controls

## Safety rules

These are built into the scanner:

- Never pays or checks out
- Never deletes anything
- Never sends real messages; forms that would contact real people are filled,
  not submitted
- Fake test data only, never real personal data
- "No visible response" is never counted as broken

## This repository

Static site, no build step and no external dependencies. Inline CSS and JS
in a single `index.html`, plus the logo.

```
index.html      the whole site
kilko-logo.jpg  brand logo
vercel.json     minimal static hosting config
```

## Local preview

```bash
python3 -m http.server 8000
# open http://localhost:8000
```

## Deploy

Vercel static hosting: import the repository, framework preset "Other", no
build command, output directory = repository root. Any static host works the
same way.

## Pricing

Free during early access.
