# WhatsApp Quiz Bot

A WhatsApp bot that automatically answers anime/manga quiz questions using Google Gemini AI, with music recognition (audio→anime) and image identification modes.

## Run & Operate

- **WhatsApp Quiz Bot** workflow — start from the Workflows panel (outputs QR code to console for WhatsApp login)
- `pnpm --filter @workspace/whatsapp-bot run test` — run module unit tests
- `pnpm --filter @workspace/api-server run dev` — run the API server (port 5000)

## Stack

- pnpm workspaces, Node.js 24, JavaScript (bot), TypeScript 5.9 (other packages)
- Bot: whatsapp-web.js + Puppeteer/Chromium for WhatsApp Web automation
- AI: Google Gemini API (gemini-2.0-flash-lite, configurable via `GEMINI_MODEL`)
- Music ID: AcrCloud API (BT mode — audio → anime)
- Image ID: Gemini Vision (ID mode — image → character/work)
- DB: MongoDB for interaction logging

## Where things live

- `artifacts/whatsapp-bot/index.js` — main entry point, bot logic and event handlers
- `artifacts/whatsapp-bot/modules/MessagePreprocessor.js` — quiz question detection & cleanup
- `artifacts/whatsapp-bot/modules/LLMInterface.js` — Gemini API interface + all prompts
- `artifacts/whatsapp-bot/modules/ResponseFormatter.js` — WhatsApp response formatting
- `artifacts/whatsapp-bot/modules/LoggerDB.js` — MongoDB interaction logger
- `artifacts/whatsapp-bot/modules/ArcCloudInterface.js` — AcrCloud music recognition

## Bot Commands

| Command   | Action |
|-----------|--------|
| `.nexton` | Activate quiz mode (auto-answer questions) |
| `.nextons`| Deactivate quiz mode |
| `.lesgo`  | Activate stealth mode (log to console only, don't send) |
| `.bien`   | Deactivate stealth mode |
| `.bt`     | Activate BT mode (audio → anime) |
| `.rt`     | Deactivate BT mode |
| `.id`     | Activate ID mode (image → character/work) |
| `.rd`     | Deactivate ID mode |
| `next`    | Target a specific user (reply to or mention them) |
| `nx`      | Disable targeting |
| `.menu`   | Show this help |

## Architecture decisions

- Session is wiped on every startup (sessions/ and .wwebjs_cache/ deleted) to force a fresh QR code
- Chromium path is resolved in priority order: env vars → Windows paths → Linux paths → Nix store → Puppeteer bundled
- MongoDB connection failure is non-fatal — bot continues without logging
- LLM returns 'Nx' if uncertain; local fallback answers checked before calling Gemini
- AcrCloud uses HMAC-SHA1 signed requests per their v1 API spec

## Required Secrets

- `GOOGLE_API_KEY` — Google Gemini API key
- `MONGODB_URI` — MongoDB Atlas connection string
- `ARCCLOUD_HOST`, `ARCCLOUD_ACCESS_KEY`, `ARCCLOUD_ACCESS_SECRET` — AcrCloud (for BT mode)

## Gotchas

- After starting the workflow, scan the QR code shown in the console **within ~60 seconds**
- If the bot disconnects, it auto-reconnects after 5s (new QR code required)
- `puppeteer` must remain in `onlyBuiltDependencies` in `pnpm-workspace.yaml` — it needs to run its postinstall script to download Chromium

## Pointers

- See the `pnpm-workspace` skill for workspace structure, TypeScript setup, and package details
