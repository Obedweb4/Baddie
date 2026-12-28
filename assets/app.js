"use strict";
const API = "https://apis.obedtech.co.ke/api/v1/xnxx";
const $ = (id) => document.getElementById(id);
const PAGE = document.body.dataset.page || "home";
const params = new URLSearchParams(location.search);
function connectionSlow() {
  const c = navigator.connection || {};
  return Boolean(c.saveData) || ["slow-2g", "2g", "3g"].includes(c.effectiveType || "");
}
function preferredQuality() {
  try {
    const saved = localStorage.getItem("ox_quality");
    if (saved === "high" || saved === "low") return saved;
  } catch { /* storage blocked */ }
  return connectionSlow() ? "low" : "high";
}
const state = { mode: "search", query: "popular", page: 1, current: null, files: null, quality: preferredQuality(), hls: null, started: false, related: [], browseSeq: 0 };
const CATEGORIES = ["milf","amateur","anal","bbw","blonde","brunette","ebony","hardcore","lesbian","massage","mature","pov","public","solo","threesome","webcam"];
const store = {
  get(k, d) { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* quota/blocked: never break the page */ } }
};
let favorites = store.get("ox_favorites", []);
let historyList = store.get("ox_history", []);

function toast(msg) { const t = $("toast"); if (!t) return; t.textContent = msg; t.classList.add("show"); setTimeout(() => t.classList.remove("show"), 3200); }
function esc(s) { return String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c])); }
// Only http(s) URLs may reach href/src/download/share sinks; http is upgraded
// to https. javascript:, data:, blob: and friends are rejected (the player's
// own HLS blob handling is internal to hls.js and never comes from user input).
function safeHttpUrl(value) {
  try {
    const u = new URL(String(value || "").trim());
    if (u.protocol !== "https:" && u.protocol !== "http:") return null;
    u.protocol = "https:";
    return u.toString();
  } catch { return null; }
}
function canonicalUrl() { return location.origin + location.pathname + location.search; }
function updateMeta(title, description) {
  if (title) document.title = title;
  const url = canonicalUrl();
  const set = (id, attr, value) => { const el = $(id); if (el && value) el.setAttribute(attr, value); };
  set("canonicalLink", "href", url);
  set("ogUrl", "content", url);
  set("ogTitle", "content", title); set("twitterTitle", "content", title);
  set("ogDescription", "content", description); set("twitterDescription", "content", description);
  const desc = document.querySelector('meta[name="description"]');
  if (desc && description) desc.setAttribute("content", description);
}
function watchUrl(video) {
  const p = new URLSearchParams();
  p.set("src", safeHttpUrl(video.video_link) || "");
  if (video.title) p.set("title", video.title);
  const thumb = safeHttpUrl(video.thumbnail); if (thumb) p.set("thumb", thumb);
  if (video.duration) p.set("duration", video.duration);
  if (video.views) p.set("views", video.views);
  return "/watch?" + p.toString();
}
function searchUrl(mode, query, page = 1) {
  const p = new URLSearchParams();
  if (mode === "category") p.set("category", query);
  else if (mode === "actor") p.set("actor", query);
  else p.set("q", query);
  if (page > 1) p.set("page", String(page));
  return "/search?" + p.toString();
}
function readBrowseParams() {
  state.page = Math.max(1, parseInt(params.get("page") || "1", 10) || 1);
  if (PAGE !== "search") { state.mode = "search"; state.query = "popular"; return; }
  if (params.get("category")) { state.mode = "category"; state.query = params.get("category"); }
  else if (params.get("actor")) { state.mode = "actor"; state.query = params.get("actor"); }
  else {
    state.mode = ["search", "category", "actor"].includes(params.get("mode")) ? params.get("mode") : "search";
    state.query = params.get("q") || "popular";
    if (state.mode === "category") state.query = state.query.toLowerCase().replace(/\s+/g, "-");
  }
}
function syncBrowseUrl() {
  if (PAGE === "home") {
    const p = new URLSearchParams();
    if (state.page > 1) p.set("page", String(state.page));
    history.pushState(null, "", "/" + (p.toString() ? "?" + p.toString() : ""));
  } else if (PAGE === "search") {
    history.pushState(null, "", searchUrl(state.mode, state.query, state.page));
  }
  updateMeta(document.title);
}

const apiInflight = new Map();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function apiOnce(path, body, timeoutMs) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(API + path, {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body), signal: ctrl.signal
    });
    const data = await res.json().catch(() => null);
    if (!res.ok || !data?.success) {
      const err = new Error(data?.error || (res.status === 429
        ? "The video service is busy right now (rate limited). Please retry in a moment."
        : `Request failed (${res.status})`));
      err.status = res.status;
      const ra = Number(res.headers.get("Retry-After"));
      if (Number.isFinite(ra) && ra > 0) err.retryAfterMs = Math.min(ra * 1000, 8000);
      throw err;
    }
    return data.result;
  } finally { clearTimeout(timer); }
}
function apiCooldownLeftMs() {
  try { return Math.max(0, Number(localStorage.getItem("ox_api_cooldown_until") || 0) - Date.now()); }
  catch { return 0; }
}
function setApiCooldown(ms) {
  try { localStorage.setItem("ox_api_cooldown_until", String(Date.now() + ms)); } catch { /* ignore */ }
}
function quotaError(ms) {
  const secs = Math.max(1, Math.ceil(ms / 1000));
  const err = new Error(`The video service is busy or out of quota. Try again in about ${secs}s.`);
  err.status = 429; err.quota = true; err.retryInSec = secs;
  return err;
}
async function api(path, body) {
  const cooldown = apiCooldownLeftMs();
  if (cooldown > 0) throw quotaError(cooldown); // circuit breaker: zero calls while cooling down
  const key = path + "|" + JSON.stringify(body || {});
  if (apiInflight.has(key)) return apiInflight.get(key);
  const run = (async () => {
    let lastErr;
    for (let attempt = 0; attempt < 3; attempt++) {
      try { return await apiOnce(path, body, 12000); }
      catch (e) {
        lastErr = e;
        if (e.status === 429 || /busy|quota|rate limit/i.test(e.message || "")) {
          // Quota protection: do not hammer a busy/quota-limited service.
          setApiCooldown(e.retryAfterMs || 60000);
          throw quotaError(apiCooldownLeftMs() || e.retryAfterMs || 60000);
        }
        const retryable = e.name === "AbortError" || e instanceof TypeError || e.status >= 500;
        if (!retryable || attempt === 2) break;
        await sleep(e.retryAfterMs || (700 * 2 ** attempt + Math.random() * 400));
      }
    }
    if (lastErr && lastErr.name === "AbortError") throw new Error("The video service took too long to respond. Check your connection and retry.");
    throw lastErr;
  })();
  apiInflight.set(key, run);
  try { return await run; } finally { apiInflight.delete(key); }
}
// Last-good content cache: refresh renders instantly, then updates in background.
const CONTENT_CACHE_KEY = "ox_content_cache_v1";
function contentCacheGet(key) {
  const all = store.get(CONTENT_CACHE_KEY, {});
  const hit = all && typeof all === "object" ? all[key] : null;
  return hit && Array.isArray(hit.videos) && hit.videos.length ? hit : null;
}
function contentCacheSet(key, videos, count) {
  if (!videos || !videos.length) return;
  const all = store.get(CONTENT_CACHE_KEY, {});
  const map = all && typeof all === "object" ? all : {};
  map[key] = { at: Date.now(), videos: videos.slice(0, 60), count: count || videos.length };
  Object.keys(map).sort((a, b) => (map[b].at || 0) - (map[a].at || 0)).slice(12).forEach((k) => delete map[k]);
  store.set(CONTENT_CACHE_KEY, map);
}
function saveFile(url, title) {
  url = safeHttpUrl(url);
  if (!url) { toast("That download link is not a valid https link"); return; }
  const name = (title || "video").replace(/[^\w\- ]+/g, "").trim().slice(0, 80) || "video";
  const a = document.createElement("a");
  a.href = `${API}/file?url=${encodeURIComponent(url)}&name=${encodeURIComponent(name + ".mp4")}`;
  a.download = name + ".mp4"; document.body.appendChild(a); a.click(); a.remove();
  toast("Download started");
}
async function downloadVideo(video, btn) {
  const old = btn.textContent; btn.disabled = true; btn.textContent = "Preparing…";
  try {
    const file = await api("/download", { video_link: video.video_link });
    saveFile(file.video_high || file.video_low, file.title || video.title);
  } catch (e) { toast(e.message); }
  finally { btn.disabled = false; btn.textContent = old; }
}
function isFav(link) { return favorites.some(f => f.video_link === link); }
function syncFavButton() {
  const b = $("favBtn");
  if (b && state.current) { b.textContent = isFav(state.current.video_link) ? "★ Favorited" : "★ Favorite"; b.classList.toggle("ghost", !isFav(state.current.video_link)); }
}
function toggleFav(video) {
  if (isFav(video.video_link)) favorites = favorites.filter(f => f.video_link !== video.video_link);
  else favorites.unshift(video);
  store.set("ox_favorites", favorites);
  toast(isFav(video.video_link) ? "Added to favorites" : "Removed from favorites");
  syncFavButton();
  if (PAGE === "favorites") renderList(favorites);
}
function card(video) {
  const el = document.createElement("article"); el.className = "card";
  const href = watchUrl(video);
  const thumbUrl = safeHttpUrl(video.thumbnail);
  const thumb = document.createElement("a");
  thumb.className = "thumb"; thumb.href = href;
  thumb.setAttribute("aria-label", "Watch " + (video.title || "video"));
  if (thumbUrl) {
    const img = document.createElement("img");
    img.loading = "lazy"; img.decoding = "async"; img.src = thumbUrl; img.alt = "";
    img.onerror = () => { img.remove(); thumb.classList.add("thumb-fallback"); };
    img.referrerPolicy = "no-referrer";
    thumb.appendChild(img);
  }
  const play = document.createElement("span");
  play.className = "playicon"; play.textContent = "▶"; play.setAttribute("aria-hidden", "true");
  thumb.appendChild(play);
  if (video.duration) {
    const badge = document.createElement("span");
    badge.className = "badge"; badge.textContent = video.duration;
    thumb.appendChild(badge);
  }
  const body = document.createElement("div"); body.className = "body";
  const title = document.createElement("div"); title.className = "title";
  const titleLink = document.createElement("a");
  titleLink.href = href; titleLink.textContent = video.title || "Untitled";
  title.appendChild(titleLink);
  const meta = document.createElement("div"); meta.className = "meta";
  meta.textContent = video.views ? "👁 " + video.views + " views" : "";
  const actions = document.createElement("div"); actions.className = "actions";
  const watchBtn = document.createElement("a");
  watchBtn.className = "btn watch"; watchBtn.href = href; watchBtn.textContent = "▶ Watch";
  const dlBtn = document.createElement("button");
  dlBtn.className = "btn ghost dl"; dlBtn.type = "button"; dlBtn.textContent = "Download";
  dlBtn.onclick = (e) => downloadVideo(video, e.currentTarget);
  const favBtn = document.createElement("button");
  favBtn.className = "iconbtn fav" + (isFav(video.video_link) ? " on" : "");
  favBtn.type = "button"; favBtn.title = "Favorite"; favBtn.setAttribute("aria-label", "Toggle favorite");
  favBtn.textContent = "★";
  favBtn.onclick = (e) => { toggleFav(video); e.currentTarget.classList.toggle("on", isFav(video.video_link)); };
  actions.append(watchBtn, dlBtn, favBtn);
  body.append(title, meta, actions);
  el.append(thumb, body);
  return el;
}
function setHero(video) {
  const img = $("heroImg"); if (!img || !video) return;
  const thumb = safeHttpUrl(video.thumbnail); if (!thumb) return;
  img.onload = () => img.classList.add("show");
  img.src = thumb;
  const btn = $("heroWatchBtn"); if (btn) btn.href = watchUrl(video);
  const feat = $("heroFeatured");
  if (feat && video.title) {
    feat.textContent = "";
    const strong = document.createElement("strong"); strong.textContent = "Featured: ";
    feat.append(strong, document.createTextNode(video.title));
    feat.classList.remove("hidden");
  }
}
function renderList(videos, append = false) {
  const grid = $("grid"); if (!grid) return;
  if (!append) grid.textContent = "";
  videos.forEach(v => grid.appendChild(card(v)));
  const empty = $("emptyMsg");
  if (empty) empty.classList.toggle("hidden", grid.children.length > 0);
}
function skeletons() { const g = $("grid"); if (!g) return; g.textContent = ""; for (let i = 0; i < 12; i++) { const d = document.createElement("div"); d.className = "skel"; g.appendChild(d); } }

function browseTitle() {
  return PAGE === "home" ? "Trending now"
    : state.mode === "category" ? `Category: ${state.query}`
    : state.mode === "actor" ? `Actor: ${state.query}`
    : `Results for \u201c${state.query}\u201d`;
}
function applyBrowseChrome(count) {
  const title = browseTitle();
  if ($("resultsTitle")) $("resultsTitle").textContent = title;
  if (PAGE === "search") {
    updateMeta(`${title} \u2014 Baddie (18+)`, `Shareable Baddie results for ${state.query}. Adults only.`);
    const h = $("searchHeading");
    if (h) { h.textContent = title.split(":")[0] + " "; const sp = document.createElement("span"); sp.textContent = state.query; h.appendChild(sp); }
  }
  if ($("resultsMeta")) $("resultsMeta").textContent = count ? `${count} videos` : "";
  if ($("pageLabel")) $("pageLabel").textContent = "Page " + state.page;
  if ($("prevBtn")) $("prevBtn").disabled = state.page <= 1;
}
function setPagerVisible(show) {
  document.querySelectorAll(".pager").forEach((el) => el.classList.toggle("hidden", !show));
}
function showBrowseError(message, hasContent) {
  const empty = $("emptyMsg"); if (!empty) return;
  empty.textContent = "";
  const p = document.createElement("p");
  p.textContent = hasContent
    ? "Showing saved results \u2014 the video service could not be reached. " + message
    : message;
  const btn = document.createElement("button");
  btn.className = "btn"; btn.type = "button"; btn.textContent = "Retry";
  const tick = () => {
    const left = apiCooldownLeftMs();
    if (left > 0) {
      btn.disabled = true;
      btn.textContent = `Retry in ${Math.ceil(left / 1000)}s`;
      setTimeout(tick, 1000);
    } else { btn.disabled = false; btn.textContent = "Retry"; }
  };
  tick();
  btn.onclick = () => browse(false, true);
  empty.append(p, btn);
  empty.classList.remove("hidden");
}
async function browse(append = false, forceRefresh = false) {
  if (PAGE === "favorites") { renderList(favorites); const m = $("resultsMeta"); if (m) m.textContent = favorites.length ? `${favorites.length} saved` : ""; return; }
  if (PAGE === "history") { renderList(historyList); const m = $("resultsMeta"); if (m) m.textContent = historyList.length ? `${historyList.length} watched` : ""; return; }
  if (!$("grid")) return;
  const seq = ++state.browseSeq;
  const cacheKey = `${state.mode}|${state.query}|${state.page}`;
  const cached = append ? null : contentCacheGet(cacheKey);
  if (cached) {
    renderList(cached.videos);
    if (PAGE === "home" && cached.videos.length) setHero(cached.videos[0]);
    applyBrowseChrome(cached.count);
    setPagerVisible(true);
    const fresh = Date.now() - (cached.at || 0) < 10 * 60 * 1000;
    if (fresh && !forceRefresh) {
      // Fresh cache: zero API calls on refresh (quota protection).
      if ($("resultsMeta")) $("resultsMeta").textContent = `${cached.count || cached.videos.length} videos \u00b7 saved results`;
      return;
    }
    if ($("resultsMeta")) $("resultsMeta").textContent = "Saved results \u00b7 updating\u2026";
  } else if (!append) {
    setPagerVisible(false);
    skeletons();
    if ($("resultsMeta")) $("resultsMeta").textContent = "Loading\u2026";
  } else if ($("moreBtn")) {
    $("moreBtn").disabled = true; $("moreBtn").textContent = "Loading\u2026";
  }
  const field = state.mode === "search" ? "q" : state.mode === "actor" ? "name" : "slug";
  try {
    const result = await api("/" + state.mode, { [field]: state.query, page: state.page });
    if (seq !== state.browseSeq) return; // a newer navigation/refresh won
    const videos = result.results || [];
    if (!append) contentCacheSet(cacheKey, videos, result.count);
    if (PAGE === "home" && !append && videos.length) setHero(videos[0]);
    if (videos.length || !cached) renderList(videos, append);
    if (!videos.length && !append && !cached) showBrowseError("No videos came back for this page. Try another search.", false);
    applyBrowseChrome(result.count);
    setPagerVisible(videos.length > 0 || Boolean(cached));
  } catch (e) {
    if (seq !== state.browseSeq) return;
    if (cached) {
      showBrowseError(e.message, true);
      if ($("resultsMeta")) $("resultsMeta").textContent = "Saved results \u00b7 service busy";
    } else if (append) {
      state.page = Math.max(1, state.page - 1); syncBrowseUrl();
      toast(e.message);
    } else {
      $("grid").textContent = "";
      setPagerVisible(false);
      showBrowseError(e.message, false);
      if ($("resultsMeta")) $("resultsMeta").textContent = "";
      if ($("resultsTitle")) $("resultsTitle").textContent = browseTitle();
    }
  } finally {
    if ($("moreBtn")) { $("moreBtn").disabled = false; $("moreBtn").textContent = "Load more"; }
  }
}

function streamCacheGet(link) {
  try {
    const hit = JSON.parse(sessionStorage.getItem("ox_stream_cache") || "null");
    if (hit && hit.link === link && Date.now() - hit.at < 5 * 60 * 1000 && hit.file) return hit.file;
  } catch { /* ignore */ }
  return null;
}
function streamCacheSet(link, file) {
  try { sessionStorage.setItem("ox_stream_cache", JSON.stringify({ link, file, at: Date.now() })); } catch { /* ignore */ }
}
function streamCacheClear() { try { sessionStorage.removeItem("ox_stream_cache"); } catch { /* ignore */ } }
async function watch(video, forceFresh = false) {
  state.current = video; state.related = []; player.resumeApplied = false; player.sourceKind = null;
  if ($("playerTitle")) $("playerTitle").textContent = video.title || "Watch on Baddie";
  if ($("playerMeta")) $("playerMeta").textContent = [video.duration, video.views ? video.views + " views" : ""].filter(Boolean).join(" \u00b7 ");
  if ($("playerStatus")) { $("playerStatus").textContent = "Loading stream\u2026"; $("playerStatus").classList.remove("error"); }
  if ($("player")) $("player").poster = safeHttpUrl(video.thumbnail) || "";
  updateMeta(`${video.title || "Watch"} \u2014 Baddie (18+)`, "Watch and download this video on Baddie. Adults only.");
  syncFavButton(); syncQualityUi();
  historyList = [video, ...historyList.filter(h => h.video_link !== video.video_link)].slice(0, 60);
  store.set("ox_history", historyList);
  try {
    // Stream first: details/related used to fire in parallel and compete for
    // the rate-limited API + bandwidth, delaying/stalling playback start.
    let file = forceFresh ? null : streamCacheGet(video.video_link);
    if (!file) {
      file = await api("/download", { video_link: video.video_link });
      streamCacheSet(video.video_link, file);
    }
    state.files = file;
    playCurrent();
    if ($("playerStatus")) $("playerStatus").textContent = "";
    const later = () => {
      api("/video", { video_link: video.video_link }).then((details) => {
        if (details && details.title && state.current && state.current.video_link === video.video_link) {
          state.current = { ...state.current, title: details.title };
          if ($("playerTitle")) $("playerTitle").textContent = details.title;
          updateMeta(`${details.title} \u2014 Baddie (18+)`, "Watch and download this video on Baddie. Adults only.");
        }
      }).catch(() => { /* title already shown from link */ });
      loadRelated(video);
    };
    if ("requestIdleCallback" in window) requestIdleCallback(later, { timeout: 4000 });
    else setTimeout(later, 1800);
  } catch (e) {
    streamCacheClear();
    if ($("playerStatus")) { $("playerStatus").textContent = e.message; $("playerStatus").classList.add("error"); }
    showPlayerError(e.message);
  }
}
// ---------- Premium player ----------
const player = {
  scrubbing: false, hideTimer: null, lastSave: 0, netRetries: 0, mediaRetries: 0,
  stallTimer: null, stallRecoveries: 0, pendingStart: null, pendingAutoplay: true,
  sourceKind: null, clickTimer: null, lastPointer: "mouse", resumeApplied: false
};
function fmtTime(sec) {
  if (!Number.isFinite(sec) || sec < 0) return "0:00";
  sec = Math.floor(sec);
  const h = Math.floor(sec / 3600), m = Math.floor((sec % 3600) / 60), s = sec % 60;
  const mm = h ? String(m).padStart(2, "0") : String(m);
  return (h ? h + ":" : "") + mm + ":" + String(s).padStart(2, "0");
}
function clampTime(t, dur) { return Math.max(0, Number.isFinite(dur) && dur > 0 ? Math.min(t, dur) : t); }
function resumeMap() { const m = store.get("ox_resume", {}); return (m && typeof m === "object") ? m : {}; }
function savedResume() {
  if (!state.current) return 0;
  const entry = resumeMap()[state.current.video_link];
  const t = entry && Number(entry.t);
  return Number.isFinite(t) && t >= 10 ? t : 0;
}
function saveResume(force = false) {
  const v = $("player"); if (!v || !state.current || !Number.isFinite(v.duration) || !v.duration) return;
  const now = Date.now();
  if (!force && now - player.lastSave < 5000) return;
  player.lastSave = now;
  const map = resumeMap(), key = state.current.video_link;
  if (v.currentTime < 10 || v.duration - v.currentTime < 15 || v.currentTime / v.duration > 0.95) delete map[key];
  else map[key] = { t: Math.floor(v.currentTime), d: Math.floor(v.duration), at: now };
  const keys = Object.keys(map).sort((a, b) => (map[b].at || 0) - (map[a].at || 0));
  keys.slice(60).forEach(k => delete map[k]);
  try { store.set("ox_resume", map); } catch { /* storage full/blocked: playback continues */ }
}
function clearResume() {
  if (!state.current) return;
  const map = resumeMap(); delete map[state.current.video_link];
  try { store.set("ox_resume", map); } catch { /* ignore */ }
}
function showSpinner(on) { const el = $("playerSpinner"); if (el) el.classList.toggle("hidden", !on); }
function showPlayerError(message) {
  showSpinner(false);
  const box = $("playerError"); if (!box) return;
  if ($("playerErrorText")) $("playerErrorText").textContent = message || "The stream could not be loaded. Check your connection, then retry or switch quality.";
  box.classList.remove("hidden");
  showControls(true);
}
function hidePlayerError() { const box = $("playerError"); if (box) box.classList.add("hidden"); }
function syncQualityUi() {
  const label = state.quality === "high" ? "HD" : "SD";
  if ($("qualityBtn")) $("qualityBtn").textContent = "Quality: " + label;
  if ($("qualityTag")) $("qualityTag").textContent = label;
}
function syncPlayUi() {
  const v = $("player"); if (!v) return;
  const playing = !v.paused && !v.ended;
  if ($("playBtn")) { $("playBtn").textContent = playing ? "⏸" : "▶"; $("playBtn").setAttribute("aria-label", playing ? "Pause" : "Play"); }
  const center = $("centerPlay");
  if (center) { center.classList.toggle("hidden", playing); center.textContent = v.ended ? "↺" : "▶"; center.setAttribute("aria-label", v.ended ? "Replay video" : "Play video"); }
  const stage = $("playerStage"); if (stage) stage.classList.toggle("playing", playing);
}
function showControls(sticky = false) {
  const stage = $("playerStage"); if (!stage) return;
  stage.classList.add("show-controls");
  clearTimeout(player.hideTimer);
  const v = $("player");
  if (!sticky && v && !v.paused && !v.ended) {
    player.hideTimer = setTimeout(() => {
      const controls = $("playerControls");
      if (controls && controls.contains(document.activeElement)) return;
      stage.classList.remove("show-controls");
    }, 2800);
  }
}
function updateSeekUi() {
  const v = $("player"), bar = $("seekBar"); if (!v || !bar) return;
  const dur = Number.isFinite(v.duration) ? v.duration : 0;
  const cur = player.scrubbing ? (Number(bar.value) / 1000) * dur : v.currentTime;
  if (!player.scrubbing) bar.value = dur ? String(Math.round((v.currentTime / dur) * 1000)) : "0";
  let buffered = 0;
  try { if (v.buffered.length) buffered = v.buffered.end(v.buffered.length - 1); } catch { buffered = 0; }
  bar.style.setProperty("--played", (dur ? (cur / dur) * 100 : 0) + "%");
  bar.style.setProperty("--buffered", (dur ? (buffered / dur) * 100 : 0) + "%");
  bar.setAttribute("aria-valuemax", String(Math.floor(dur)));
  bar.setAttribute("aria-valuenow", String(Math.floor(cur)));
  bar.setAttribute("aria-valuetext", fmtTime(cur) + " of " + fmtTime(dur));
  if ($("timeCurrent")) $("timeCurrent").textContent = fmtTime(cur);
  if ($("timeDuration")) $("timeDuration").textContent = fmtTime(dur);
}
function seekBy(delta) {
  const v = $("player"); if (!v || !Number.isFinite(v.duration)) return;
  v.currentTime = clampTime(v.currentTime + delta, v.duration);
  flashSeek(delta);
  updateSeekUi(); showControls();
}
function flashSeek(delta) {
  const el = $("seekFlash"); if (!el) return;
  el.textContent = (delta > 0 ? "⏩ +" : "⏪ ") + delta + "s";
  el.className = "seekflash " + (delta > 0 ? "right" : "left");
  clearTimeout(el._t); el._t = setTimeout(() => el.classList.add("hidden"), 650);
}
function togglePlay() {
  const v = $("player"); if (!v) return;
  hidePlayerError();
  const end = $("endScreen"); if (end) end.classList.add("hidden");
  if (v.ended) v.currentTime = 0;
  if (v.paused) v.play().catch(() => showControls(true)); else v.pause();
  showControls();
}
function applyHlsQuality() {
  const hls = state.hls;
  if (!hls || !hls.levels || hls.levels.length < 2) return false;
  if (state.quality === "high") {
    // Auto ABR capped to player size. Forcing the top level (old behaviour)
    // caused constant rebuffering on mobile data.
    hls.autoLevelCapping = -1;
    if (hls.currentLevel !== -1) hls.currentLevel = -1;
  } else {
    const heights = hls.levels.map((l, i) => ({ i, h: l.height || 0 })).sort((a, b) => a.h - b.h);
    const sd = heights.filter(x => x.h && x.h <= 480);
    hls.autoLevelCapping = (sd.length ? sd[sd.length - 1] : heights[0]).i;
    if (hls.currentLevel > hls.autoLevelCapping) hls.nextLevel = hls.autoLevelCapping;
  }
  return true;
}
function fallbackToMp4(reason) {
  const v = $("player"), f = state.files; if (!v || !f) return false;
  const mp4 = safeHttpUrl(state.quality === "high" ? (f.video_high || f.video_low) : (f.video_low || f.video_high));
  if (!mp4 || player.sourceKind === "mp4") return false;
  const at = v.currentTime || player.pendingStart || 0, wasPlaying = !v.paused;
  if (state.hls) { try { state.hls.destroy(); } catch { /* already gone */ } state.hls = null; }
  player.sourceKind = "mp4"; player.pendingStart = at; player.pendingAutoplay = wasPlaying;
  v.src = mp4; v.load();
  if ($("playerStatus")) $("playerStatus").textContent = reason || "Switched to MP4 fallback.";
  return true;
}
function playCurrent(opts = {}) {
  const v = $("player"), f = state.files; if (!v || !f) return;
  hidePlayerError();
  const end = $("endScreen"); if (end) end.classList.add("hidden");
  player.pendingStart = opts.startAt != null ? opts.startAt : (player.resumeApplied ? null : savedResume() || null);
  player.pendingAutoplay = opts.autoplay !== false;
  player.netRetries = 0; player.mediaRetries = 0; player.stallRecoveries = 0;
  if (state.hls) { try { state.hls.destroy(); } catch { /* already gone */ } state.hls = null; }
  const mp4 = safeHttpUrl(state.quality === "high" ? (f.video_high || f.video_low) : (f.video_low || f.video_high));
  const hlsUrl = safeHttpUrl(f.hls);
  if (!mp4 && !hlsUrl) { showPlayerError("No playable https stream was returned for this video."); return; }
  showSpinner(true); syncQualityUi();
  if (hlsUrl && window.Hls && Hls.isSupported()) {
    player.sourceKind = "hls";
    state.hls = new Hls({
      // Reliability over max quality: start low, ABR up, deep VOD buffer.
      capLevelToPlayerSize: true, capLevelOnFPSDrop: true,
      startLevel: 0, autoStartLoad: true, startFragPrefetch: true,
      lowLatencyMode: false, progressive: true, enableWorker: true,
      maxBufferLength: 45, maxMaxBufferLength: 90, backBufferLength: 30,
      maxBufferSize: 60 * 1000 * 1000, maxBufferHole: 0.5,
      abrEwmaDefaultEstimate: connectionSlow() ? 700000 : 2500000,
      abrBandWidthFactor: 0.85, abrBandWidthUpFactor: 0.7,
      manifestLoadingTimeOut: 10000, manifestLoadingMaxRetry: 2,
      manifestLoadingRetryDelay: 1000, manifestLoadingMaxRetryTimeout: 8000,
      levelLoadingTimeOut: 10000, levelLoadingMaxRetry: 3,
      levelLoadingRetryDelay: 1000, levelLoadingMaxRetryTimeout: 8000,
      fragLoadingTimeOut: 20000, fragLoadingMaxRetry: 4,
      fragLoadingRetryDelay: 1000, fragLoadingMaxRetryTimeout: 8000
    });
    state.hls.loadSource(hlsUrl); state.hls.attachMedia(v);
    state.hls.on(Hls.Events.MANIFEST_PARSED, () => applyHlsQuality());
    state.hls.on(Hls.Events.ERROR, (_, d) => {
      if (!d.fatal) return;
      if (d.type === Hls.ErrorTypes.NETWORK_ERROR && player.netRetries < 3) {
        player.netRetries++; showSpinner(true);
        if ($("playerStatus")) $("playerStatus").textContent = "Connection hiccup — retrying stream (" + player.netRetries + "/3)…";
        try { state.hls.startLoad(); return; } catch { /* fall through */ }
      }
      if (d.type === Hls.ErrorTypes.MEDIA_ERROR && player.mediaRetries < 2) {
        player.mediaRetries++; showSpinner(true);
        try { state.hls.recoverMediaError(); return; } catch { /* fall through */ }
      }
      if (!fallbackToMp4("HLS stream failed — switched to MP4 fallback.")) {
        showPlayerError("The stream failed to load. Retry, or switch quality and try again.");
      }
    });
  } else if (hlsUrl && v.canPlayType("application/vnd.apple.mpegurl")) {
    player.sourceKind = "native-hls"; v.src = hlsUrl; v.load();
  } else {
    player.sourceKind = "mp4"; v.src = mp4; v.load();
  }
  if (player.pendingAutoplay) v.play().catch(() => { showSpinner(false); showControls(true); });
  syncPlayUi(); showControls();
}
function switchQuality() {
  const v = $("player"); if (!v) return;
  state.quality = state.quality === "high" ? "low" : "high";
  try { localStorage.setItem("ox_quality", state.quality); } catch { /* ignore */ }
  syncQualityUi(); hidePlayerError();
  if (player.sourceKind === "hls" && applyHlsQuality()) {
    showSpinner(true);
    toast("Quality: " + (state.quality === "high" ? "HD" : "SD"));
    setTimeout(() => { if (!v.seeking) showSpinner(false); }, 1200);
    return;
  }
  toast("Switching to " + (state.quality === "high" ? "HD" : "SD") + "…");
  playCurrent({ startAt: v.currentTime || 0, autoplay: !v.paused && !v.ended });
}
function goNext() {
  const next = (state.related || [])[0];
  if (next) location.href = watchUrl(next);
  else toast("No related video yet");
}
function initPlayerControls() {
  const v = $("player"), stage = $("playerStage");
  if (!v || !stage || stage.dataset.ready) return;
  stage.dataset.ready = "1";
  v.removeAttribute("controls");
  if (store.get("ox_theater", false)) { stage.closest(".playerwrap")?.classList.add("theater"); $("theaterBtn")?.setAttribute("aria-pressed", "true"); }
  const pipBtn = $("pipBtn");
  if (pipBtn && (!document.pictureInPictureEnabled || v.disablePictureInPicture)) pipBtn.classList.add("hidden");

  if ($("playBtn")) $("playBtn").onclick = togglePlay;
  if ($("centerPlay")) $("centerPlay").onclick = (e) => { e.stopPropagation(); togglePlay(); };
  if ($("backBtn")) $("backBtn").onclick = () => seekBy(-10);
  if ($("fwdBtn")) $("fwdBtn").onclick = () => seekBy(10);
  if ($("nextBtn2")) $("nextBtn2").onclick = goNext;
  if ($("endNextBtn")) $("endNextBtn").onclick = goNext;
  if ($("replayBtn")) $("replayBtn").onclick = () => { $("endScreen")?.classList.add("hidden"); v.currentTime = 0; v.play().catch(() => {}); };
  if ($("moreBtn2")) $("moreBtn2").onclick = () => { $("endScreen")?.classList.add("hidden"); $("relatedGrid")?.scrollIntoView({ behavior: "smooth" }); };
  if ($("retryBtn")) $("retryBtn").onclick = () => {
    if (state.current) { streamCacheClear(); watch(state.current, true); }
    else playCurrent({ startAt: v.currentTime || savedResume() || 0, autoplay: true });
  };
  if ($("errorQualityBtn")) $("errorQualityBtn").onclick = () => { hidePlayerError(); switchQuality(); };
  if ($("restartBtn")) $("restartBtn").onclick = () => { clearResume(); v.currentTime = 0; $("resumeBar")?.classList.add("hidden"); v.play().catch(() => {}); };
  if ($("resumeDismiss")) $("resumeDismiss").onclick = () => $("resumeBar")?.classList.add("hidden");
  if ($("speedSelect")) $("speedSelect").onchange = (e) => { v.playbackRate = Number(e.target.value) || 1; toast("Speed " + e.target.value + "×"); };
  if ($("muteBtn")) $("muteBtn").onclick = () => { v.muted = !v.muted; syncVolumeUi(); };
  if ($("volumeBar")) $("volumeBar").oninput = (e) => { v.volume = Number(e.target.value); v.muted = v.volume === 0; syncVolumeUi(); };
  function syncVolumeUi() {
    if ($("volumeBar")) $("volumeBar").value = String(v.muted ? 0 : v.volume);
    if ($("muteBtn")) { $("muteBtn").textContent = v.muted || v.volume === 0 ? "🔇" : v.volume < 0.5 ? "🔉" : "🔊"; $("muteBtn").setAttribute("aria-label", v.muted ? "Unmute" : "Mute"); }
  }
  if ($("fullscreenBtn")) $("fullscreenBtn").onclick = async () => {
    try {
      if (document.fullscreenElement) await document.exitFullscreen();
      else if (stage.requestFullscreen) await stage.requestFullscreen();
      else if (v.webkitEnterFullscreen) v.webkitEnterFullscreen();
    } catch { toast("Fullscreen is not available here"); }
  };
  if (pipBtn) pipBtn.onclick = async () => {
    try {
      if (document.pictureInPictureElement) await document.exitPictureInPicture();
      else await v.requestPictureInPicture();
    } catch { toast("Picture in picture is not available for this stream"); }
  };
  if ($("theaterBtn")) $("theaterBtn").onclick = () => {
    const wrap = stage.closest(".playerwrap"); if (!wrap) return;
    const on = wrap.classList.toggle("theater");
    $("theaterBtn").setAttribute("aria-pressed", String(on));
    try { store.set("ox_theater", on); } catch { /* ignore */ }
    stage.scrollIntoView({ behavior: "smooth", block: "start" });
  };

  const bar = $("seekBar");
  if (bar) {
    bar.addEventListener("pointerdown", () => { player.scrubbing = true; showControls(true); });
    bar.addEventListener("input", () => { player.scrubbing = true; updateSeekUi(); });
    bar.addEventListener("change", () => {
      if (Number.isFinite(v.duration) && v.duration) v.currentTime = (Number(bar.value) / 1000) * v.duration;
      player.scrubbing = false; updateSeekUi(); showControls();
    });
    bar.addEventListener("pointerup", () => { setTimeout(() => { player.scrubbing = false; }, 0); });
  }

  stage.addEventListener("pointermove", () => showControls());
  stage.addEventListener("pointerdown", (e) => { player.lastPointer = e.pointerType || "mouse"; });
  v.addEventListener("click", (e) => {
    const rect = v.getBoundingClientRect(), x = (e.clientX - rect.left) / rect.width;
    if (e.detail === 2) { clearTimeout(player.clickTimer); seekBy(x < 0.5 ? -10 : 10); return; }
    clearTimeout(player.clickTimer);
    player.clickTimer = setTimeout(() => {
      if (player.lastPointer === "touch") {
        if (stage.classList.contains("show-controls") && !v.paused) stage.classList.remove("show-controls");
        else showControls();
      } else togglePlay();
    }, 260);
  });
  v.addEventListener("dblclick", (e) => e.preventDefault());

  v.addEventListener("loadedmetadata", () => {
    if ($("speedSelect")) v.playbackRate = Number($("speedSelect").value) || 1;
    updateSeekUi();
    if (player.pendingStart && Number.isFinite(v.duration) && player.pendingStart < v.duration - 5) {
      const at = player.pendingStart;
      v.currentTime = at;
      if (!player.resumeApplied && at >= 10 && savedResume()) {
        if ($("resumeText")) $("resumeText").textContent = "Resumed at " + fmtTime(at);
        $("resumeBar")?.classList.remove("hidden");
        setTimeout(() => $("resumeBar")?.classList.add("hidden"), 8000);
      }
      player.resumeApplied = true;
    }
    player.pendingStart = null;
    if (player.pendingAutoplay) v.play().catch(() => showControls(true));
  });
  v.addEventListener("timeupdate", () => { updateSeekUi(); saveResume(); });
  v.addEventListener("progress", updateSeekUi);
  v.addEventListener("durationchange", updateSeekUi);
  v.addEventListener("play", () => { syncPlayUi(); showControls(); });
  v.addEventListener("pause", () => { syncPlayUi(); showControls(true); saveResume(true); });
  v.addEventListener("playing", () => { player.stallRecoveries = 0; clearTimeout(player.stallTimer); showSpinner(false); hidePlayerError(); if ($("playerStatus")) $("playerStatus").textContent = ""; syncPlayUi(); });
  v.addEventListener("waiting", () => { showSpinner(true); armStallRecovery(); });
  v.addEventListener("stalled", () => { showSpinner(true); armStallRecovery(); });
  v.addEventListener("canplay", () => showSpinner(false));
  v.addEventListener("seeking", () => showSpinner(true));
  v.addEventListener("seeked", () => { showSpinner(false); updateSeekUi(); saveResume(true); });
  v.addEventListener("volumechange", syncVolumeUi);
  v.addEventListener("ended", () => {
    clearResume(); syncPlayUi(); showSpinner(false); showControls(true);
    $("endScreen")?.classList.remove("hidden");
    if ($("endNextBtn")) $("endNextBtn").disabled = !(state.related || []).length;
  });
  v.addEventListener("error", () => {
    if (!v.getAttribute("src") && player.sourceKind === "hls") return;
    if (!fallbackToMp4("Stream error — switched to MP4 fallback.")) {
      showPlayerError("This stream could not be played. Retry, or switch quality and try again.");
    }
  });
  function armStallRecovery() {
    clearTimeout(player.stallTimer);
    player.stallTimer = setTimeout(() => {
      if (v.paused || v.ended || v.readyState >= 3) { showSpinner(false); return; }
      player.stallRecoveries++;
      if ($("playerStatus")) $("playerStatus").textContent = "Buffering\u2026 recovering stream (try " + player.stallRecoveries + ")";
      if (player.stallRecoveries === 1) {
        // Gentle nudge past a buffer hole + resume fragment loading.
        try { v.currentTime = Math.min(v.currentTime + 0.1, v.duration || v.currentTime + 0.1); } catch { /* ignore */ }
        if (state.hls) { try { state.hls.startLoad(v.currentTime); } catch { /* next step */ } }
        v.play().catch(() => {});
        armStallRecovery();
      } else if (player.stallRecoveries === 2) {
        // Step down instead of looping at a bitrate the network cannot sustain.
        if (state.quality === "high") {
          state.quality = "low";
          try { localStorage.setItem("ox_quality", "low"); } catch { /* ignore */ }
          syncQualityUi();
          toast("Slow connection \u2014 switched to SD for smoother playback");
          if (player.sourceKind === "hls" && applyHlsQuality()) {
            if (state.hls) { try { state.hls.startLoad(v.currentTime); } catch { /* ignore */ } }
            v.play().catch(() => {});
            armStallRecovery();
            return;
          }
          playCurrent({ startAt: v.currentTime || 0, autoplay: true });
          return;
        }
        if (state.hls) { try { state.hls.recoverMediaError(); } catch { /* next step */ } }
        armStallRecovery();
      } else if (!fallbackToMp4("Stream kept stalling \u2014 switched to MP4 fallback.")) {
        showPlayerError("Playback keeps stalling on this connection. Retry, or switch to SD for a lighter stream.");
      }
    }, 8000);
  }
  document.addEventListener("keydown", (e) => {
    if (PAGE !== "watch" || e.metaKey || e.ctrlKey || e.altKey) return;
    const t = e.target;
    if (t && (t.tagName === "INPUT" || t.tagName === "SELECT" || t.tagName === "TEXTAREA" || t.isContentEditable)) return;
    const k = e.key.toLowerCase();
    if (k === " " || k === "k") { e.preventDefault(); togglePlay(); }
    else if (k === "arrowright") { e.preventDefault(); seekBy(10); }
    else if (k === "arrowleft") { e.preventDefault(); seekBy(-10); }
    else if (k === "arrowup") { e.preventDefault(); v.volume = Math.min(1, v.volume + 0.1); v.muted = false; }
    else if (k === "arrowdown") { e.preventDefault(); v.volume = Math.max(0, v.volume - 0.1); }
    else if (k === "m") { v.muted = !v.muted; }
    else if (k === "f") { $("fullscreenBtn")?.click(); }
    else if (k === "p") { pipBtn?.click(); }
  });
  window.addEventListener("pagehide", () => {
    saveResume(true);
    if (state.hls) { try { state.hls.destroy(); } catch { /* already gone */ } state.hls = null; }
  });
  document.addEventListener("visibilitychange", () => { if (document.hidden) saveResume(true); });
  syncPlayUi(); syncVolumeUi(); syncQualityUi(); updateSeekUi(); showControls(true);
}
async function loadRelated(video) {
  const grid = $("relatedGrid"); if (!grid) return;
  grid.textContent = "";
  const relKey = "related|" + video.video_link;
  const relCached = contentCacheGet(relKey);
  if (relCached) {
    state.related = relCached.videos.slice(0, 12);
    if ($("nextBtn2")) $("nextBtn2").disabled = !state.related.length;
    state.related.forEach(v => grid.appendChild(card(v)));
    return;
  }
  try {
    const result = await api("/related", { video_link: video.video_link, page: 1 });
    contentCacheSet(relKey, result.results || [], result.count);
    state.related = (result.results || []).slice(0, 12);
    if ($("nextBtn2")) $("nextBtn2").disabled = !state.related.length;
    state.related.forEach(v => grid.appendChild(card(v)));
    if (!grid.children.length) { const p = document.createElement("p"); p.className = "muted"; p.textContent = "No related videos."; grid.appendChild(p); }
  } catch { const p = document.createElement("p"); p.className = "muted"; p.textContent = "No related videos."; grid.appendChild(p); }
}

// Share canonical Baddie page/video URLs (never the source-site link)
function sharePayload(scope) {
  if (scope === "video" && state.current) {
    const title = state.current.title || "Watch on Baddie";
    return { title, text: title, url: canonicalUrl() };
  }
  return { title: document.title, text: document.title, url: canonicalUrl() };
}
async function copyShareLink(url) {
  try {
    if (navigator.clipboard && window.isSecureContext) await navigator.clipboard.writeText(url);
    else {
      const ta = document.createElement("textarea"); ta.value = url; ta.style.position = "fixed"; ta.style.opacity = "0";
      document.body.appendChild(ta); ta.select(); document.execCommand("copy"); ta.remove();
    }
    toast("Link copied");
  } catch { toast("Copy failed — long-press the address bar to copy"); }
}
async function doShare(scope, kind) {
  const d = sharePayload(scope);
  const text = encodeURIComponent(d.text), url = encodeURIComponent(d.url);
  if (kind === "copy") return copyShareLink(d.url);
  if (kind === "native") {
    if (navigator.share) { try { await navigator.share(d); } catch (e) { if (e && e.name !== "AbortError") copyShareLink(d.url); } }
    else copyShareLink(d.url);
    return;
  }
  const targets = {
    whatsapp: `https://wa.me/?text=${text}%20${url}`,
    x: `https://twitter.com/intent/tweet?text=${text}&url=${url}`,
    telegram: `https://t.me/share/url?url=${url}&text=${text}`
  };
  if (targets[kind]) window.open(targets[kind], "_blank", "noopener,noreferrer");
}

function buildChips() {
  const box = $("chips"); if (!box) return;
  CATEGORIES.forEach(slug => {
    const a = document.createElement("a");
    a.className = "chip" + (state.mode === "category" && state.query === slug ? " active" : "");
    a.textContent = slug;
    a.href = searchUrl("category", slug);
    box.appendChild(a);
  });
}
function initPageData() {
  if (state.started) return;
  state.started = true;
  readBrowseParams();
  buildChips();
  if (PAGE === "home" || PAGE === "search" || PAGE === "favorites" || PAGE === "history") browse();
  if (PAGE === "watch") {
    const src = safeHttpUrl(params.get("src") || params.get("v") || params.get("link") || params.get("video_link") || "") || "";
    if (!src) {
      if ($("playerTitle")) $("playerTitle").textContent = "No video selected";
      if ($("playerStatus")) { $("playerStatus").textContent = "Open a video from Discover or paste a link above. "; const a = document.createElement("a"); a.href = "/"; a.textContent = "Go to Discover"; $("playerStatus").appendChild(a); }
      return;
    }
    watch({
      title: params.get("title") || "Watch on Baddie",
      video_link: src,
      thumbnail: params.get("thumb") || "",
      duration: params.get("duration") || "",
      views: params.get("views") || ""
    });
  }
}

// Header / common controls (present on every page)
readBrowseParams();
if ($("mode")) $("mode").value = state.mode;
if ($("query") && PAGE === "search") $("query").value = state.query === "popular" ? "" : state.query;
updateMeta(document.title);
if ($("searchForm")) $("searchForm").onsubmit = (e) => {
  e.preventDefault();
  const q = $("query").value.trim(); if (!q) return;
  const mode = $("mode").value;
  location.href = searchUrl(mode, mode === "category" ? q.toLowerCase().replace(/\s+/g, "-") : q);
};
if ($("pasteBtn")) $("pasteBtn").onclick = () => {
  const link = prompt("Paste a video link:"); if (!link) return;
  const safe = safeHttpUrl(link);
  if (!safe) { toast("Paste a valid https video link"); return; }
  location.href = watchUrl({ title: "Pasted video", video_link: safe });
};
if ($("exitBtn")) $("exitBtn").onclick = () => { location.href = "https://www.google.com"; };
document.querySelectorAll("[data-share]").forEach(b => b.onclick = () => doShare(b.dataset.shareScope || "page", b.dataset.share));
if ($("sharePageBtn")) $("sharePageBtn").onclick = () => doShare("page", "native");

// Classic top navbar: mobile menu toggle + shrink/blur on scroll
const topNavbar = $("topNavbar"), navMenuBtn = $("navMenuBtn");
function setNavMenu(open) {
  if (!topNavbar || !navMenuBtn) return;
  topNavbar.classList.toggle("menu-open", open);
  navMenuBtn.setAttribute("aria-expanded", String(open));
  navMenuBtn.setAttribute("aria-label", open ? "Close navigation menu" : "Open navigation menu");
}
setNavMenu(false);
if (navMenuBtn) navMenuBtn.onclick = (e) => { e.stopPropagation(); setNavMenu(!topNavbar.classList.contains("menu-open")); };
document.querySelectorAll(".navbar-link").forEach(a => a.addEventListener("click", () => setNavMenu(false)));
document.addEventListener("click", (e) => { if (topNavbar && !topNavbar.contains(e.target)) setNavMenu(false); });
document.addEventListener("keydown", (e) => { if (e.key === "Escape") setNavMenu(false); });
let navScrollTicking = false;
window.addEventListener("scroll", () => {
  if (navScrollTicking) return; navScrollTicking = true;
  requestAnimationFrame(() => {
    if (topNavbar) topNavbar.classList.toggle("scrolled", window.scrollY > 24);
    navScrollTicking = false;
  });
}, { passive: true });

// Pager keeps the URL shareable (page is in the query string)
if ($("prevBtn")) $("prevBtn").onclick = () => { if (state.page > 1) { state.page--; syncBrowseUrl(); browse(); window.scrollTo({ top: 0, behavior: "smooth" }); } };
if ($("nextBtn")) $("nextBtn").onclick = () => { state.page++; syncBrowseUrl(); browse(); window.scrollTo({ top: 0, behavior: "smooth" }); };
if ($("moreBtn")) $("moreBtn").onclick = () => { state.page++; syncBrowseUrl(); browse(true); };
window.addEventListener("popstate", () => {
  if (PAGE === "home" || PAGE === "search") {
    const p = new URLSearchParams(location.search);
    state.page = Math.max(1, parseInt(p.get("page") || "1", 10) || 1);
    if (PAGE === "search") {
      if (p.get("category")) { state.mode = "category"; state.query = p.get("category"); }
      else if (p.get("actor")) { state.mode = "actor"; state.query = p.get("actor"); }
      else { state.mode = p.get("mode") || "search"; state.query = p.get("q") || "popular"; }
    }
    if (sessionStorage.getItem("ox_adult") === "1") browse();
  }
});

// Player controls (watch page)
initPlayerControls();
if ($("dlHd")) $("dlHd").onclick = () => state.files && saveFile(state.files.video_high || state.files.video_low, state.files.title);
if ($("dlSd")) $("dlSd").onclick = () => state.files && saveFile(state.files.video_low || state.files.video_high, state.files.title);
if ($("qualityBtn")) $("qualityBtn").onclick = switchQuality;
if ($("favBtn")) $("favBtn").onclick = () => state.current && toggleFav(state.current);
if ($("closePlayer")) $("closePlayer").onclick = () => {
  saveResume(true);
  if (state.hls) { try { state.hls.destroy(); } catch { /* already gone */ } state.hls = null; }
  const v = $("player"); if (v) { v.pause(); v.removeAttribute("src"); v.load(); }
  if (history.length > 1) history.back(); else location.href = "/";
};

// Batch page
if ($("batchBtn")) $("batchBtn").onclick = async () => {
  const rawLinks = $("batchInput").value.split(/\s+/).map(s => s.trim()).filter(Boolean).slice(0, 10);
  const links = rawLinks.map(safeHttpUrl).filter(Boolean);
  if (!links.length) return toast("Paste at least one valid https link");
  if (links.length < rawLinks.length) toast((rawLinks.length - links.length) + " invalid link(s) skipped");
  const btn = $("batchBtn"); btn.disabled = true; btn.textContent = "Fetching…";
  try {
    const result = await api("/batch-download", { video_links: links });
    const box = $("batchResults"); box.textContent = "";
    (result.results || []).forEach((file, i) => {
      const row = document.createElement("div"); row.className = "row";
      const label = document.createElement("span");
      label.className = "batch-title";
      label.textContent = file.title || ("Video " + (i + 1));
      row.appendChild(label);
      if (file.video_high) { const b = document.createElement("button"); b.className = "btn"; b.type = "button"; b.textContent = "Download HD"; b.onclick = () => saveFile(file.video_high, file.title); row.appendChild(b); }
      if (file.video_low) { const b = document.createElement("button"); b.className = "btn ghost"; b.type = "button"; b.textContent = "Download SD"; b.onclick = () => saveFile(file.video_low, file.title); row.appendChild(b); }
      box.appendChild(row);
    });
    if (result.failed) toast(result.failed + " link(s) failed");
    if (!(result.results || []).length) { const p = document.createElement("p"); p.className = "muted"; p.textContent = "No downloads came back. Check the links."; box.appendChild(p); }
  } catch (e) { toast(e.message); }
  finally { btn.disabled = false; btn.textContent = "Get download links"; }
};

// Age gate on every page, remembered for the browser session as before.
// Deep links stay gated: no API data loads until the visitor enters.
if (sessionStorage.getItem("ox_adult") === "1") {
  const gate = $("agegate"); if (gate) gate.remove();
  initPageData();
} else if (!$("agegate")) {
  initPageData();
} else if ($("enterBtn")) {
  $("enterBtn").onclick = () => {
    sessionStorage.setItem("ox_adult", "1");
    const gate = $("agegate"); if (gate) gate.remove();
    initPageData();
  };
}


// ---- PWA: install prompt + service worker (app shell only) ----
(function initPwa() {
  const installBtns = () => document.querySelectorAll(".installBtn");
  const standalone = window.matchMedia("(display-mode: standalone)").matches || window.navigator.standalone === true;
  let deferredPrompt = null;
  const isIos = /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
  const isSafari = /^((?!chrome|android|crios|fxios).)*safari/i.test(navigator.userAgent);
  function showInstall(show) { installBtns().forEach((b) => b.classList.toggle("hidden", !show || standalone)); }
  if (!standalone && isIos && isSafari) showInstall(true); // iOS has no beforeinstallprompt
  window.addEventListener("beforeinstallprompt", (e) => { e.preventDefault(); deferredPrompt = e; showInstall(true); });
  window.addEventListener("appinstalled", () => { deferredPrompt = null; showInstall(false); toast("Baddie installed"); });
  installBtns().forEach((b) => b.addEventListener("click", async () => {
    if (deferredPrompt) {
      deferredPrompt.prompt();
      try { await deferredPrompt.userChoice; } catch { /* dismissed */ }
      deferredPrompt = null; showInstall(false);
    } else if (isIos) {
      toast("On iPhone/iPad: tap Share, then Add to Home Screen");
    } else {
      toast("Use your browser menu: Install app / Add to Home Screen");
    }
  }));
  const retry = $("retryBtn");
  if (retry) retry.onclick = () => location.reload();
  if ("serviceWorker" in navigator && window.isSecureContext) {
    window.addEventListener("load", async () => {
      try {
        const reg = await navigator.serviceWorker.register("/sw.js", { scope: "/" });
        reg.addEventListener("updatefound", () => {
          const worker = reg.installing;
          if (!worker) return;
          worker.addEventListener("statechange", () => {
            if (worker.state === "installed" && navigator.serviceWorker.controller) {
              toast("Baddie update ready — tap to reload");
              const t = $("toast");
              if (t) t.onclick = () => { worker.postMessage({ type: "SKIP_WAITING" }); location.reload(); };
            }
          });
        });
      } catch { /* PWA is progressive enhancement; site works without it */ }
    });
  }
})();
