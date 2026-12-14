# Kilko scan engine

A Playwright clickthrough scanner that clicks through a site to find what breaks.

## What it does

- Clicks buttons and links
- Fills forms with fake test data
- Reports console errors, failed requests, and unresponsive elements

## Safety rules

- Never pays, checks out, deletes, or sends real messages
- Fake data only

## Usage

```bash
node qa-clickthrough.mjs <url>
```

## Requirements

- Node
- Playwright Chromium
