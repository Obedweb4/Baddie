# Baddie — XNXX website (18+)

A smart single-page website for the XNXX endpoints on the Obed Tech API
(https://apis.obedtech.co.ke). No build step and no API key in the frontend —
it calls your public API, which holds the RapidAPI key server-side.

## Features
- 18+ age gate
- Search videos, browse categories (chips), search actors
- Stream in the built-in player (HLS with MP4 fallback), HD/SD quality switch
- Download HD / SD in the same tab (no new tab)
- Related videos under the player
- Video details, paste-a-link watch/download
- Batch download: paste up to 10 links, get HD/SD buttons for each
- Favorites and watch history (saved in the browser)
- Pagination and Load more

## Deploy
Upload `index.html` to a new GitHub repo and import it in Vercel
(framework preset: Other), or drag the folder into Netlify Drop.
Then point your domain (for example baddie.obedtech.co.ke) at it.

## API used
Base: https://apis.obedtech.co.ke/api/v1/xnxx
- POST /search {q,page} · POST /category {slug,page} · POST /actor {name,page}
- POST /download {video_link} · POST /batch-download {video_links[]}
- POST /video {video_link} · POST /related {video_link,page}
- GET /file?url=...&name=... (same-tab download)
