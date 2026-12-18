<picture>
  <source media="(prefers-color-scheme: dark)" srcset=".github/readme/header-dark.svg" />
  <source media="(prefers-color-scheme: light)" srcset=".github/readme/header-light.svg" />
  <img src=".github/readme/header-light.svg" width="100%" alt="Khala AI Agents: An embeddable AI support assistant, live on TAMYIZ as Vee." />
</picture>

<p align="center">
  <a href="https://khala-ai-agents.pages.dev"><img src="https://img.shields.io/badge/LIVE_DEMO-khala--ai--agents.pages.dev-FFD60A?style=for-the-badge&labelColor=0B0B0B" alt="Live Demo" /></a>
</p>

<p align="center">
  <img src="https://img.shields.io/badge/Plain_JavaScript-0B0B0B?style=flat-square&logo=javascript&logoColor=FFD60A" alt="Plain JavaScript" />
  <img src="https://img.shields.io/badge/Web_Components-0B0B0B?style=flat-square&logo=webcomponentsdotorg&logoColor=FFD60A" alt="Web Components" />
  <img src="https://img.shields.io/badge/Gemini_API-0B0B0B?style=flat-square&logo=googlegemini&logoColor=FFD60A" alt="Gemini API" />
  <img src="https://img.shields.io/badge/Cloudflare_Pages-0B0B0B?style=flat-square&logo=cloudflare&logoColor=FFD60A" alt="Cloudflare Pages" />
  <img src="https://img.shields.io/badge/Tests-node%3Atest-FFD60A?style=flat-square&labelColor=0B0B0B" alt="Tests: node:test" />
</p>

# Khala AI Agents

An embeddable customer support assistant. One script tag adds a chat widget that answers from a business's own knowledge base. It runs on the [TAMYIZ](https://tamyiz.pages.dev) shop as **Vee**.

## The problem

A small shop gets the same questions at all hours, and a general chatbot invents prices and policies. Khala gives the model only that business's FAQs, policies and product list, and still answers from the FAQs when the model is unavailable.

## How it answers

```mermaid
flowchart TB
  W[Chat widget<br/>Web Component] --> A[Chat API]
  A --> O{Website<br/>allowed?}
  O -- no --> X[403]
  O -- yes --> Q{Exact FAQ?}
  Q -- yes --> R[Instant answer]
  Q -- no --> G[Gemini, with FAQs<br/>and product list]
  G -- answer --> R2[Reply]
  G -- unavailable --> F[Closest FAQ]
```

Without a Gemini key, it runs in demo mode and answers from the FAQs only.

## Features

- A Web Component in Shadow DOM, so the site's styles and the widget's do not clash
- Several Gemini models tried in turn, each with a 5 second limit
- Product list read from the client's own API
- Keyboard, phone and offline states, and an optional guided tour of the page
- One JSON file per client

## Technology

Plain JavaScript. The same logic (`src/agent-core.js`) runs on Cloudflare Pages Functions (`functions/`) and on Express (`server.js`). Tests use Node's test runner.

## Run it locally

Needs Node 22 or newer.

```bash
git clone https://github.com/sahil-naseer/khala-ai-agents.git
cd khala-ai-agents
npm install
cp .env.example .env
npm start
```

Open http://localhost:3000. Run the tests with `npm test`.

| Setting | Used for | Needed |
| :-- | :-- | :-- |
| `GEMINI_API_KEY` | Model answers. Leave the placeholder for demo mode | Optional |
| `GEMINI_MODEL` | Model to try first | Optional |
| `PORT` | Local server port, default 3000 | Optional |

## Add it to a website

```html
<script src="https://YOUR-DOMAIN.com/widget.js" data-client="tamyiz" defer></script>
```

The website must be listed in that client's `allowedOrigins`.

## Add a client

1. Copy `templates/template-client.json` to `clients/<client-id>.json` (lowercase letters, numbers, hyphens).
2. Fill in the name, greeting, escalation contact and `knowledgeBase.faqs`.
3. List its websites in `allowedOrigins`: exact origins, or `https://*.example.com` for subdomains.
4. For Cloudflare, import the file in `src/edge-agent.js` and add it to `EDGE_CLIENTS`.

Only one client, TAMYIZ, is set up today.

## Security

- Requests from websites that are not listed are refused. This does not stop scripts, which can fake the header
- 30 chat messages a minute per IP address, counted separately in each Cloudflare isolate
- Provider errors are never shown to visitors
- The API key stays on the server

Please report problems through [private vulnerability reporting](https://github.com/sahil-naseer/khala-ai-agents/security/advisories/new).

## Deploy

The Cloudflare Pages project is not connected to Git, so merging does not deploy. From an up-to-date `main`:

```bash
npx wrangler pages deploy public --project-name khala-ai-agents --branch main
```

TAMYIZ serves its own copy of `widget.js`, so copy widget changes there too. Cloudflare keeps old deployments online at their own addresses: after a security fix, delete them.

## Roadmap

- Rate limits shared across Cloudflare isolates
- Load clients on Cloudflare without a code change

## License

No license. The code is public to read; all rights are reserved.
