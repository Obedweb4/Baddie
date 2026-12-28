# Baddie — XNXX website (18+)

A modern multi-page website for the XNXX endpoints on the Obed Tech API
(https://apis.obedtech.co.ke). No build step and no API key in the frontend —
it calls your public API, server-side. Deployed on Vercel as a static site.

## Pages (clean, shareable URLs)
- `/` — Discover / popular right now (`/?page=2` for later pages)
- `/search?q=...` — video search · `/search?category=milf` — category ·
  `/search?actor=...` — actor (add `&page=2` for later pages)
- `/categories` — browse all categories
- `/watch?src=<video link>&title=...` — player page; share buttons copy/share
  this Baddie link, so whoever opens it lands on the same video
- `/favorites` — saved favorites (browser storage)
- `/history` — watch history (browser storage)
- `/batch` — batch download, up to 10 links

`vercel.json` enables clean URLs and rewrites each route to its `.html` file,
so direct load, refresh and back/forward on deep links work on Vercel.
Shared styling/logic lives in `assets/app.css` and `assets/app.js`.

## Features
- 18+ age gate on every page (remembered for the browser session)
- Search videos, browse categories, search actors
- Stream in the built-in player (HLS with MP4 fallback), HD/SD quality switch
- Download HD / SD in the same tab (no new tab)
- Related videos under the player
- Video details, paste-a-link watch/download
- Batch download: paste up to 10 links, get HD/SD buttons for each
- Favorites and watch history (saved in the browser, shared across pages)
- Pagination and Load more, with the page number kept in the URL
- Share buttons (native share, copy link, WhatsApp, X, Telegram) that share
  the current Baddie page/video URL

## API used
Base: https://apis.obedtech.co.ke/api/v1/xnxx
- POST /search {q,page} · POST /category {slug,page} · POST /actor {name,page}
- POST /download {video_link} · POST /batch-download {video_links[]}
- POST /video {video_link} · POST /related {video_link,page}
- GET /file?url=...&name=... (same-tab download)
