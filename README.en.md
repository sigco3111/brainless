# BRAINLESS

![Status: v1.0](https://img.shields.io/badge/status-v1.0-2ea043)

*It has no brain. It just redesigned Tokyo's rail network.*

BRAINLESS is a slime mold lab game for the web. You keep a living *Physarum polycephalum* in a petri dish on a night-time university lab bench, and you recreate the real experiments that made this brainless organism famous: it solves mazes, rebuilds the Tokyo rail network, remembers where it has been, balances its diet, learns to ignore a bitter bridge and anticipates a cold snap. Every result is checked against the published paper, and the results plate shows your run next to the real finding.

![The slime mold growing from a small culture into a network of tubes between oat flakes](docs/media/hero.gif)

**Play it:** https://brainless.stewartgregerson.workers.dev (Chrome or Edge with WebGPU)

**Landing page:** https://brainless-3g0.pages.dev

Version 1.0.1, by Samizdat Publications.

## What is in the game
- **Experiments:** nine levels, each a real published experiment (Nakagaki 2000, Tero 2010, Reid 2012, Dussutour 2010, Boisseau 2016, Vogel and Dussutour 2016, Saigusa 2008, Latty and Beekman 2011), with medals, a voice memo from the lab director and a journal plate of your result against the paper's.
- **Map Lab:** pick any region on Earth. Its towns become oat flakes, its sea and mountains become light, and the mold grows a network that is scored against the real roads. Export a poster or a 3D-printable relief.
- **Beat the Mold:** draw your own network on the same towns and see who builds the better one.
- **The Blob:** your own pet mold. Name it and feed it. It lives on between visits, dries into a dormant sclerotium if you neglect it (it never dies) and wakes with a drop of water. When you come back it shows a time-lapse of what it did while you were away.
- **Sandbox:** every tool and a toy box (laser pointer, coins, beads, sugar, ice, stencils, food dye that rides the flow inside the tubes), a microscope that dives into one tube to watch the cytoplasm stream and reverse, and time-lapse export to MP4 or GIF.

## What you need to play
A recent Chrome or Edge on a computer with a graphics card that supports WebGPU (most from the last five years). The game simulates one to four million agents on the GPU. On a browser without WebGPU it shows a page that explains what to use instead.

## Run it on this PC
You need Node.js 22 or newer (already installed here). Open Windows PowerShell and run these one at a time.

Install the parts (first time only, about a minute):
```powershell
cd "C:\Users\stewa\Documents\Claude\Brainless"; npm install
```

Play the development build, then open http://127.0.0.1:5199/ in Chrome:
```powershell
cd "C:\Users\stewa\Documents\Claude\Brainless"; npm run dev
```

Build the release version and preview it exactly as it would be served, then open http://127.0.0.1:5198/ in Chrome:
```powershell
cd "C:\Users\stewa\Documents\Claude\Brainless"; npm run build; npm run preview
```

Stop either one with Ctrl+C in that PowerShell window.

## Putting it online
The game is live at https://brainless.stewartgregerson.workers.dev, served by Cloudflare Workers from the static release build (`deploy\wrangler.jsonc`). To publish a new version after a change:
```powershell
cd "C:\Users\stewa\Documents\Claude\Brainless"; npm run deploy
```

## How it was checked
- **Science:** twelve detectors (D1 to D12) measure the network you can see in the dish, on five random seeds each, and four of five must show the published behavior (`npm run qa:sim`). Notes on every paper and number: `docs/SCIENCE_NOTES.md`.
- **Looks and feel:** two blind critics judge the game from footage only, never the code: Gemini 4 Neon watches gameplay videos with sound, and a Claude reviewer looks at contact sheets. Every round is logged in `docs/CRITIC_LOG.md`.
- **Code:** type checks, lint, about 500 unit tests and a rule against em and en dashes in any text people read.

## Where things are
- `PROGRESS.md`: where the build stands, with a checkpoint for every milestone.
- `DECISIONS.md`: why things are the way they are.
- `CHANGELOG.md`: what is in each version.
- `ASSET_LEDGER.md`: every generated or downloaded asset with its source and licence; the in-game Credits page lists them too.
- The making-of page (private): https://claude.ai/artifact/JPgL3bQvLR9gC5t44PPyMK

## Credits
Designed and directed by Stewart Gregerson. Built with Claude Opus 5.5, with Fable 5.2 consults and Sonnet 5.5 helpers. Voice, music and sound made with ElevenLabs; map data from GeoNames, Natural Earth and OpenStreetMap contributors (ODbL); full list in the game's Credits page.
