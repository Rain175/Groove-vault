// server.ts
import express from "express";
import fs from "fs";
import os from "os";
import path from "path";
import { fileURLToPath } from "url";
import dotenv from "dotenv";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { Readable } from "node:stream";

// src/utils/archive.ts
function extractYear(releaseDate) {
  if (!releaseDate) return "Unknown";
  const match = releaseDate.match(/(\d{4})/);
  return match ? match[1] : "Unknown";
}
function classifyReleaseType(trackCount, collectionName) {
  const lower = (collectionName || "").toLowerCase();
  if (/\b(greatest hits|best of|anthology|compilation|collection|essentials|complete)\b/.test(
    lower
  )) {
    return "compilation";
  }
  if (/\bep\b/.test(lower) || /\b-\s*ep$/i.test(collectionName || "")) {
    return "ep";
  }
  if (/\bsingle\b/.test(lower) || /\b-\s*single$/i.test(collectionName || "")) {
    return "single";
  }
  if (trackCount <= 3) return "single";
  if (trackCount <= 6) return "ep";
  return "album";
}
function isPrivateOrBlockedHost(hostname) {
  const h = hostname.trim().toLowerCase().replace(/^\[|\]$/g, "");
  if (!h) return true;
  if (h === "localhost" || h === "0.0.0.0" || h === "::1" || h === "::" || h.endsWith(".local") || h.endsWith(".internal") || h === "metadata.google.internal") {
    return true;
  }
  const ipv4 = h.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (ipv4) {
    const [a, b] = [Number(ipv4[1]), Number(ipv4[2])];
    if (a === 127 || a === 10 || a === 0) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a >= 224) return true;
  }
  if (h.startsWith("fc") || h.startsWith("fd") || h.startsWith("fe80:") || h.startsWith("::ffff:127.")) {
    return true;
  }
  return false;
}
function validateCustomApiUrl(raw) {
  const trimmed = (raw || "").trim();
  if (!trimmed) {
    return { valid: false, error: "Enter a base URL such as https://api.example.com" };
  }
  let parsed;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { valid: false, error: "Must be a valid absolute URL including https://" };
  }
  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
    return { valid: false, error: "Only http:// and https:// endpoints are supported." };
  }
  if (isPrivateOrBlockedHost(parsed.hostname)) {
    return { valid: false, error: "Localhost, private network, and metadata addresses are not allowed." };
  }
  const normalized = parsed.toString().replace(/\/+$/, "");
  return { valid: true, normalized };
}

// src/utils/piped.ts
var DEFAULT_PIPED_INSTANCE_URL = "https://pipedapi.kavin.rocks";
var DEFAULT_PIPED_INSTANCES = [
  { name: "kavin.rocks (Official)", apiUrl: "https://pipedapi.kavin.rocks", cdn: true },
  { name: "leptons.xyz", apiUrl: "https://pipedapi.leptons.xyz", cdn: true },
  { name: "adminforge.de", apiUrl: "https://pipedapi.adminforge.de", cdn: false },
  { name: "piped.yt", apiUrl: "https://api.piped.yt", cdn: false },
  { name: "private.coffee", apiUrl: "https://api.piped.private.coffee", cdn: false },
  { name: "reallyaweso.me", apiUrl: "https://pipedapi.reallyaweso.me", cdn: false },
  { name: "ducks.party", apiUrl: "https://pipedapi.ducks.party", cdn: false },
  { name: "drgns.space", apiUrl: "https://pipedapi.drgns.space", cdn: false },
  { name: "nosebs.ru", apiUrl: "https://pipedapi.nosebs.ru", cdn: false },
  { name: "privacy.com.de", apiUrl: "https://piped-api.privacy.com.de", cdn: false },
  { name: "kavin.rocks libre", apiUrl: "https://pipedapi-libre.kavin.rocks", cdn: false }
];
var UNWANTED_VARIANT_WORDS = [
  "remix",
  "live",
  "karaoke",
  "instrumental",
  "cover",
  "slowed",
  "reverb",
  "nightcore",
  "sped up",
  "8d",
  "acoustic",
  "parody",
  "reaction",
  "tutorial",
  "teaser",
  "snippet",
  "trailer",
  "mashup",
  "tribute"
];
function normalizePipedText(input) {
  return (input || "").toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/\((feat|ft|with)\.?[^)]*\)/gi, " ").replace(/\[(feat|ft|with)\.?[^\]]*\]/gi, " ").replace(/\b(official\s+(audio|video|music\s+video|lyric\s+video)|lyrics?|hq|hd|4k|audio)\b/gi, " ").replace(/[^a-z0-9\s]/g, " ").replace(/\s+/g, " ").trim();
}
function extractPipedVideoId(item) {
  if (item.videoId && /^[a-zA-Z0-9_-]{6,20}$/.test(item.videoId)) {
    return item.videoId;
  }
  const rawUrl = item.url || "";
  if (!rawUrl) return null;
  const vMatch = rawUrl.match(/[?&]v=([a-zA-Z0-9_-]{6,20})/);
  if (vMatch) return vMatch[1];
  const shortMatch = rawUrl.match(/\/(?:watch|shorts|embed)\/([a-zA-Z0-9_-]{6,20})/);
  if (shortMatch) return shortMatch[1];
  return null;
}
function parsePipedInstancesMarkdown(markdown) {
  const seen = /* @__PURE__ */ new Set();
  const results = [];
  for (const line of (markdown || "").split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed.includes("|") || trimmed.startsWith("---") || trimmed.startsWith("Instance Name")) {
      continue;
    }
    const cols = trimmed.split("|").map((c) => c.trim());
    if (cols.length < 2) continue;
    const name = cols[0];
    const urlCandidate = cols[1];
    if (!name || !/^https?:\/\//i.test(urlCandidate)) continue;
    const check = validateCustomApiUrl(urlCandidate);
    if (!check.valid || !check.normalized || seen.has(check.normalized)) continue;
    seen.add(check.normalized);
    results.push({
      name,
      apiUrl: check.normalized,
      locations: cols[2] || void 0,
      cdn: cols[3] ? /^yes$/i.test(cols[3]) : void 0
    });
  }
  return results;
}
function scorePipedSearchCandidate(item, target) {
  const type = (item.type || "stream").toLowerCase();
  if (type !== "stream") return -1e3;
  if (item.isShort) return -500;
  if (!extractPipedVideoId(item)) return -1e3;
  const rawTitle = (item.title || "").toLowerCase();
  const rawUploader = (item.uploaderName || item.author || "").toLowerCase();
  const normTitle = normalizePipedText(item.title || "");
  const normUploader = normalizePipedText(item.uploaderName || item.author || "");
  const targetTitle = normalizePipedText(target.title);
  const targetArtist = normalizePipedText(target.artist);
  let score = 0;
  if (targetTitle) {
    if (normTitle === targetTitle) {
      score += 55;
    } else if (normTitle.includes(targetTitle)) {
      score += 36;
    } else {
      const targetWords = targetTitle.split(" ").filter((w) => w.length > 1);
      if (targetWords.length > 0) {
        const matched = targetWords.filter((w) => normTitle.includes(w)).length;
        score += Math.round(matched / targetWords.length * 32);
      }
    }
  }
  if (targetArtist) {
    const isTopic = rawUploader.includes(" - topic");
    if (normUploader.includes(targetArtist)) {
      score += isTopic ? 42 : 26;
    } else if (normTitle.includes(targetArtist)) {
      score += 18;
    } else {
      const artistWords = targetArtist.split(" ").filter((w) => w.length > 1);
      if (artistWords.length > 0) {
        const matched = artistWords.filter(
          (w) => normUploader.includes(w) || normTitle.includes(w)
        ).length;
        score += Math.round(matched / artistWords.length * 16);
      }
    }
  }
  if (rawUploader.endsWith(" - topic")) score += 12;
  if (/\bofficial audio\b/.test(rawTitle)) score += 6;
  const durationSec = typeof item.duration === "number" && item.duration > 0 ? item.duration : 0;
  if (target.durationMs && target.durationMs > 0 && durationSec > 0) {
    const targetSec = target.durationMs / 1e3;
    const diff = Math.abs(durationSec - targetSec);
    if (diff <= 3) score += 40;
    else if (diff <= 8) score += 28;
    else if (diff <= 15) score += 14;
    else if (diff <= 30) score += 2;
    else if (diff <= 60) score -= 18;
    else score -= 45;
  } else if (durationSec > 0 && durationSec < 45) {
    score -= 25;
  }
  const rawTargetTitle = (target.title || "").toLowerCase();
  for (const word of UNWANTED_VARIANT_WORDS) {
    if (rawTitle.includes(word) && !rawTargetTitle.includes(word)) {
      score -= 24;
    }
  }
  return score;
}
function extensionFromMimeOrFormat(mimeType, format) {
  const mime = (mimeType || "").toLowerCase();
  const fmt = (format || "").toLowerCase();
  if (mime.includes("mp4") || mime.includes("m4a") || mime.includes("aac") || fmt === "m4a") {
    return "m4a";
  }
  if (mime.includes("mpeg") || mime.includes("mp3") || fmt === "mp3") {
    return "mp3";
  }
  if (mime.includes("webm") || fmt === "webm" || fmt === "opus") {
    return "webm";
  }
  if (mime.includes("ogg") || fmt === "ogg") {
    return "ogg";
  }
  return "m4a";
}
function isValidStreamUrl(rawUrl) {
  if (!rawUrl || typeof rawUrl !== "string") return false;
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== "https:" && parsed.protocol !== "http:") return false;
    return !isPrivateOrBlockedHost(parsed.hostname);
  } catch {
    return false;
  }
}
function pickBestPipedAudioStream(streams, maxBytes = 55 * 1024 * 1024) {
  const eligible = (streams || []).filter((s) => {
    if (!s || s.videoOnly) return false;
    if (!isValidStreamUrl(s.url)) return false;
    if (typeof s.contentLength === "number" && s.contentLength > maxBytes) return false;
    return true;
  });
  if (eligible.length === 0) return null;
  const isM4a = (s) => extensionFromMimeOrFormat(s.mimeType, s.format) === "m4a";
  const isMp3 = (s) => extensionFromMimeOrFormat(s.mimeType, s.format) === "mp3";
  const scoreStream = (s) => {
    const bitrate2 = Number(s.bitrate) || 0;
    const formatScore = isM4a(s) ? 1e3 : isMp3(s) ? 800 : 400;
    const bitrateScore = bitrate2 > 0 ? Math.min(bitrate2, 32e4) / 1e3 : 64;
    return formatScore + bitrateScore;
  };
  eligible.sort((a, b) => scoreStream(b) - scoreStream(a));
  const best = eligible[0];
  const fileExtension = extensionFromMimeOrFormat(best.mimeType, best.format);
  const defaultMime = fileExtension === "m4a" ? "audio/mp4" : fileExtension === "mp3" ? "audio/mpeg" : fileExtension === "webm" ? "audio/webm" : "audio/ogg";
  const rawMime = (best.mimeType || "").split(";")[0].trim().toLowerCase();
  const mimeType = rawMime.startsWith("audio/") ? rawMime : defaultMime;
  const bitrate = Number(best.bitrate) || 0;
  const quality = best.quality || (bitrate > 0 ? `${Math.round(bitrate / 1e3)} kbps` : fileExtension.toUpperCase());
  return {
    url: best.url,
    mimeType,
    fileExtension,
    bitrate,
    quality
  };
}

// src/utils/invidious.ts
var DEFAULT_INVIDIOUS_INSTANCE_URL = "https://invidious.tiekoetter.com";
var DEFAULT_INVIDIOUS_INSTANCES = [
  { name: "tiekoetter.com", apiUrl: "https://invidious.tiekoetter.com", api: true },
  { name: "chocolatemoo53.com", apiUrl: "https://yt.chocolatemoo53.com", api: true, cors: true },
  { name: "nadeko.net", apiUrl: "https://inv.nadeko.net", api: false, cors: false },
  { name: "nerdvpn.de", apiUrl: "https://invidious.nerdvpn.de", api: false, cors: false }
];
var UNWANTED_VARIANT_WORDS2 = [
  "remix",
  "live",
  "karaoke",
  "instrumental",
  "cover",
  "slowed",
  "reverb",
  "nightcore",
  "sped up",
  "8d",
  "acoustic",
  "parody",
  "reaction",
  "tutorial",
  "teaser",
  "snippet",
  "trailer",
  "mashup",
  "tribute"
];
function extractInvidiousVideoId(item) {
  if (item.videoId && /^[a-zA-Z0-9_-]{6,20}$/.test(item.videoId)) {
    return item.videoId;
  }
  return null;
}
function scoreInvidiousSearchCandidate(item, target) {
  const type = (item.type || "video").toLowerCase();
  if (type !== "video") return -1e3;
  if (item.liveNow) return -500;
  if (!extractInvidiousVideoId(item)) return -1e3;
  const rawTitle = (item.title || "").toLowerCase();
  const rawAuthor = (item.author || "").toLowerCase();
  const normTitle = normalizePipedText(item.title || "");
  const normAuthor = normalizePipedText(item.author || "");
  const targetTitle = normalizePipedText(target.title);
  const targetArtist = normalizePipedText(target.artist);
  let score = 0;
  if (targetTitle) {
    if (normTitle === targetTitle) {
      score += 55;
    } else if (normTitle.includes(targetTitle)) {
      score += 36;
    } else {
      const targetWords = targetTitle.split(" ").filter((w) => w.length > 1);
      if (targetWords.length > 0) {
        const matched = targetWords.filter((w) => normTitle.includes(w)).length;
        score += Math.round(matched / targetWords.length * 32);
      }
    }
  }
  if (targetArtist) {
    const isTopic = rawAuthor.includes(" - topic");
    if (normAuthor.includes(targetArtist)) {
      score += isTopic ? 42 : 26;
    } else if (normTitle.includes(targetArtist)) {
      score += 18;
    } else {
      const artistWords = targetArtist.split(" ").filter((w) => w.length > 1);
      if (artistWords.length > 0) {
        const matched = artistWords.filter(
          (w) => normAuthor.includes(w) || normTitle.includes(w)
        ).length;
        score += Math.round(matched / artistWords.length * 16);
      }
    }
  }
  if (rawAuthor.endsWith(" - topic")) score += 12;
  if (/\bofficial audio\b/.test(rawTitle)) score += 6;
  const durationSec = typeof item.lengthSeconds === "number" && item.lengthSeconds > 0 ? item.lengthSeconds : 0;
  if (target.durationMs && target.durationMs > 0 && durationSec > 0) {
    const targetSec = target.durationMs / 1e3;
    const diff = Math.abs(durationSec - targetSec);
    if (diff <= 3) score += 40;
    else if (diff <= 8) score += 28;
    else if (diff <= 15) score += 14;
    else if (diff <= 30) score += 2;
    else if (diff <= 60) score -= 18;
    else score -= 45;
  } else if (durationSec > 0 && durationSec < 45) {
    score -= 25;
  }
  const rawTargetTitle = (target.title || "").toLowerCase();
  for (const word of UNWANTED_VARIANT_WORDS2) {
    if (rawTitle.includes(word) && !rawTargetTitle.includes(word)) {
      score -= 24;
    }
  }
  return score;
}
function pickBestInvidiousAudioStream(formats, maxBytes = 55 * 1024 * 1024) {
  const eligible = (formats || []).filter((f) => {
    if (!f) return false;
    const mime = (f.type || "").toLowerCase();
    const isAudio = mime.startsWith("audio/") || Boolean(f.audioQuality) && !f.resolution;
    if (!isAudio) return false;
    if (!isValidStreamUrl(f.url)) return false;
    const clen = Number(f.clen || 0);
    if (clen > 0 && clen > maxBytes) return false;
    return true;
  });
  if (eligible.length === 0) return null;
  const getExt = (f) => extensionFromMimeOrFormat(f.type, f.container || f.encoding);
  const scoreFormat = (f) => {
    const ext = getExt(f);
    const bitrate2 = Number(f.bitrate) || 0;
    const formatScore = ext === "m4a" ? 1e3 : ext === "mp3" ? 800 : 400;
    const bitrateScore = bitrate2 > 0 ? Math.min(bitrate2, 32e4) / 1e3 : 64;
    return formatScore + bitrateScore;
  };
  eligible.sort((a, b) => scoreFormat(b) - scoreFormat(a));
  const best = eligible[0];
  const fileExtension = getExt(best);
  const rawMime = (best.type || "").split(";")[0].trim().toLowerCase();
  const defaultMime = fileExtension === "m4a" ? "audio/mp4" : fileExtension === "mp3" ? "audio/mpeg" : fileExtension === "webm" ? "audio/webm" : "audio/ogg";
  const mimeType = rawMime.startsWith("audio/") ? rawMime : defaultMime;
  const bitrate = Number(best.bitrate) || 0;
  const quality = bitrate > 0 ? `${Math.round(bitrate / 1e3)} kbps` : best.audioQuality ? String(best.audioQuality).replace(/^AUDIO_QUALITY_/i, "").toLowerCase() : fileExtension.toUpperCase();
  return {
    url: best.url,
    mimeType,
    fileExtension,
    bitrate,
    quality
  };
}
function parseInvidiousInstancesList(raw) {
  if (!Array.isArray(raw)) return [];
  const seen = /* @__PURE__ */ new Set();
  const results = [];
  for (const entry of raw) {
    if (!Array.isArray(entry) || entry.length < 2) continue;
    const host = String(entry[0] || "").trim();
    const meta = entry[1];
    if (!meta || meta.type !== "https" || typeof meta.uri !== "string") continue;
    const check = validateCustomApiUrl(meta.uri);
    if (!check.valid || !check.normalized || seen.has(check.normalized)) continue;
    seen.add(check.normalized);
    results.push({
      name: host || new URL(check.normalized).hostname,
      apiUrl: check.normalized,
      api: meta.api === true,
      cors: meta.cors === true
    });
  }
  return results;
}

// server.ts
dotenv.config();
var __filename = fileURLToPath(import.meta.url);
var __dirname = path.dirname(__filename);
var PORT = Number(process.env.PORT) || 3e3;
var REQUEST_TIMEOUT_MS = 12e3;
var MAX_PROXY_BYTES = 60 * 1024 * 1024;
var PIPED_INSTANCES_DOC_URL = "https://raw.githubusercontent.com/TeamPiped/documentation/main/content/docs/public-instances/index.md";
var PIPED_INSTANCES_CACHE_TTL_MS = 60 * 60 * 1e3;
var PIPED_MATCH_CACHE_TTL_MS = 30 * 60 * 1e3;
var PIPED_STREAM_CACHE_TTL_MS = 12 * 60 * 1e3;
var PIPED_REQUEST_TIMEOUT_MS = 9e3;
var MAX_CACHE_ENTRIES = 500;
var cachedPipedInstances = null;
var pipedMatchCache = /* @__PURE__ */ new Map();
var pipedStreamCache = /* @__PURE__ */ new Map();
function setBoundedCache(map, key, value) {
  if (map.size >= MAX_CACHE_ENTRIES && !map.has(key)) {
    const oldestKey = map.keys().next().value;
    if (oldestKey !== void 0) map.delete(oldestKey);
  }
  map.set(key, value);
}
async function fetchWithSafeRedirects(rawUrl, options = {}) {
  const { headers = {}, timeoutMs = REQUEST_TIMEOUT_MS, maxHops = 3 } = options;
  let currentUrl = new URL(rawUrl);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    for (let hop = 0; hop <= maxHops; hop += 1) {
      if (currentUrl.protocol !== "https:" && currentUrl.protocol !== "http:") {
        throw new Error("Only http:// and https:// URLs are allowed.");
      }
      if (isPrivateOrBlockedHost(currentUrl.hostname)) {
        throw new Error("Target host is not permitted.");
      }
      const attempt = await fetch(currentUrl.toString(), {
        signal: controller.signal,
        redirect: "manual",
        headers
      });
      if (attempt.status >= 300 && attempt.status < 400) {
        const location = attempt.headers.get("location");
        if (!location || hop === maxHops) {
          throw new Error("Too many redirects while contacting upstream host.");
        }
        currentUrl = new URL(location, currentUrl);
        continue;
      }
      return attempt;
    }
    throw new Error("Too many redirects while contacting upstream host.");
  } finally {
    clearTimeout(timer);
  }
}
async function getPipedInstancesList() {
  if (cachedPipedInstances && cachedPipedInstances.expiresAt > Date.now()) {
    return cachedPipedInstances.list;
  }
  try {
    const res = await fetchWithSafeRedirects(PIPED_INSTANCES_DOC_URL, {
      timeoutMs: 6e3,
      headers: { "User-Agent": "GrooveVault/1.0", Accept: "text/plain" }
    });
    if (res.ok) {
      const md = await res.text();
      const parsed = parsePipedInstancesMarkdown(md);
      if (parsed.length > 0) {
        const merged = [...parsed];
        for (const fallback of DEFAULT_PIPED_INSTANCES) {
          if (!merged.some((item) => item.apiUrl === fallback.apiUrl)) {
            merged.push(fallback);
          }
        }
        cachedPipedInstances = {
          list: merged,
          expiresAt: Date.now() + PIPED_INSTANCES_CACHE_TTL_MS
        };
        return merged;
      }
    }
  } catch {
  }
  return DEFAULT_PIPED_INSTANCES;
}
async function buildCandidatePipedInstances(preferredRaw, autoFailover) {
  const candidates = [];
  const pushUnique = (raw) => {
    const check = validateCustomApiUrl(raw);
    if (check.valid && check.normalized && !candidates.includes(check.normalized)) {
      candidates.push(check.normalized);
    }
  };
  if (preferredRaw.trim()) {
    const check = validateCustomApiUrl(preferredRaw);
    if (!check.valid || !check.normalized) {
      throw new Error(check.error || "Invalid Piped instance URL.");
    }
    candidates.push(check.normalized);
  } else {
    pushUnique(DEFAULT_PIPED_INSTANCE_URL);
  }
  if (autoFailover) {
    const list = await getPipedInstancesList();
    for (const item of list) {
      pushUnique(item.apiUrl);
    }
  }
  return candidates.slice(0, autoFailover ? 6 : 1);
}
async function fetchPipedJson(url, timeoutMs = PIPED_REQUEST_TIMEOUT_MS) {
  const res = await fetchWithSafeRedirects(url, {
    timeoutMs,
    headers: {
      "User-Agent": "GrooveVault/1.0 (Discography Archiver)",
      Accept: "application/json"
    }
  });
  if (!res.ok) {
    throw new Error(`HTTP ${res.status}`);
  }
  const contentType = (res.headers.get("content-type") || "").toLowerCase();
  if (!contentType.includes("json")) {
    throw new Error(`Unexpected response type (${contentType || "unknown"})`);
  }
  return await res.json();
}
async function searchPipedOnInstance(baseUrl, query, filter) {
  const data = await fetchPipedJson(
    `${baseUrl}/search?q=${encodeURIComponent(query)}&filter=${filter}`
  );
  if (!data || !Array.isArray(data.items)) {
    throw new Error("Malformed Piped search payload");
  }
  return data.items;
}
async function resolvePipedVideoMatch(params) {
  const cacheKey = `${params.preferredInstance}::${params.autoFailover ? "1" : "0"}::${params.artist.toLowerCase()}::${params.title.toLowerCase()}::${Math.round((params.durationMs || 0) / 1e3)}`;
  const cached = pipedMatchCache.get(cacheKey);
  if (cached && cached.expiresAt > Date.now()) {
    return cached;
  }
  const instances = await buildCandidatePipedInstances(
    params.preferredInstance,
    params.autoFailover
  );
  const query = [params.artist, params.title].filter(Boolean).join(" ").trim();
  const errors = [];
  for (const baseUrl of instances) {
    try {
      let items = await searchPipedOnInstance(baseUrl, query, "music_songs");
      let ranked = items.map((item) => ({
        item,
        videoId: extractPipedVideoId(item),
        score: scorePipedSearchCandidate(item, {
          artist: params.artist,
          title: params.title,
          durationMs: params.durationMs
        })
      })).filter((entry) => entry.videoId && entry.score > 10).sort((a, b) => b.score - a.score);
      if (ranked.length === 0) {
        items = await searchPipedOnInstance(
          baseUrl,
          `${params.artist} - ${params.title}`.trim(),
          "videos"
        );
        ranked = items.map((item) => ({
          item,
          videoId: extractPipedVideoId(item),
          score: scorePipedSearchCandidate(item, {
            artist: params.artist,
            title: params.title,
            durationMs: params.durationMs
          })
        })).filter((entry) => entry.videoId && entry.score > 0).sort((a, b) => b.score - a.score);
      }
      if (ranked.length > 0) {
        const best = ranked[0];
        const match = {
          videoId: best.videoId,
          title: best.item.title || params.title,
          uploader: best.item.uploaderName || best.item.author || params.artist,
          durationSec: typeof best.item.duration === "number" ? best.item.duration : 0,
          instance: baseUrl,
          expiresAt: Date.now() + PIPED_MATCH_CACHE_TTL_MS
        };
        setBoundedCache(pipedMatchCache, cacheKey, match);
        return match;
      }
      errors.push(`${new URL(baseUrl).hostname}: no matching track found`);
    } catch (err) {
      const msg = err instanceof Error ? err.message : "unreachable";
      errors.push(`${new URL(baseUrl).hostname}: ${msg}`);
    }
  }
  throw new Error(
    `Could not find a working Piped match (${errors.slice(0, 3).join("; ")}${errors.length > 3 ? "; ..." : ""}). Try switching instances in Settings.`
  );
}
async function resolvePipedAudioStream(params) {
  let targetVideoId = (params.videoId || "").trim();
  let matchMeta = {
    title: params.title || "",
    uploader: params.artist || "",
    durationSec: params.durationMs ? Math.round(params.durationMs / 1e3) : 0
  };
  if (targetVideoId) {
    if (!/^[a-zA-Z0-9_-]{6,20}$/.test(targetVideoId)) {
      throw new Error("Invalid Piped video identifier.");
    }
  } else {
    if (!params.title?.trim()) {
      throw new Error("Provide either videoId or track title to resolve a Piped stream.");
    }
    const matched = await resolvePipedVideoMatch({
      artist: params.artist || "",
      title: params.title,
      durationMs: params.durationMs,
      preferredInstance: params.preferredInstance,
      autoFailover: params.autoFailover
    });
    targetVideoId = matched.videoId;
    matchMeta = {
      title: matched.title,
      uploader: matched.uploader,
      durationSec: matched.durationSec,
      instance: matched.instance
    };
  }
  const streamKey = `${targetVideoId}::${params.preferredInstance}`;
  if (!params.forceRefresh) {
    const cached = pipedStreamCache.get(streamKey);
    if (cached && cached.expiresAt > Date.now()) {
      return cached;
    }
  }
  const baseCandidates = await buildCandidatePipedInstances(
    params.preferredInstance,
    params.autoFailover
  );
  const instances = matchMeta.instance ? [matchMeta.instance, ...baseCandidates.filter((u) => u !== matchMeta.instance)] : baseCandidates;
  const errors = [];
  for (const baseUrl of instances) {
    try {
      const data = await fetchPipedJson(
        `${baseUrl}/streams/${encodeURIComponent(targetVideoId)}`
      );
      if (!data || !Array.isArray(data.audioStreams) || data.audioStreams.length === 0) {
        errors.push(`${new URL(baseUrl).hostname}: ${data?.message || data?.error || "no audio streams returned"}`);
        continue;
      }
      const best = pickBestPipedAudioStream(data.audioStreams, MAX_PROXY_BYTES);
      if (!best) {
        errors.push(`${new URL(baseUrl).hostname}: no compatible audio stream available`);
        continue;
      }
      const resolved = {
        videoId: targetVideoId,
        title: data.title || matchMeta.title,
        uploader: data.uploader || matchMeta.uploader,
        durationSec: typeof data.duration === "number" ? data.duration : matchMeta.durationSec,
        instance: baseUrl,
        audioUrl: best.url,
        mimeType: best.mimeType,
        fileExtension: best.fileExtension,
        bitrate: best.bitrate,
        quality: best.quality,
        expiresAt: Date.now() + PIPED_STREAM_CACHE_TTL_MS
      };
      setBoundedCache(pipedStreamCache, streamKey, resolved);
      return resolved;
    } catch (err) {
      const msg = err instanceof Error ? err.message : "unreachable";
      errors.push(`${new URL(baseUrl).hostname}: ${msg}`);
    }
  }
  throw new Error(
    `Piped instances could not return an audio stream (${errors.slice(0, 3).join("; ")}${errors.length > 3 ? "; ..." : ""}). Try another instance in Settings.`
  );
}
var MEDIA_HOST_ALLOWLIST = [
  "mzstatic.com",
  "itunes.apple.com",
  "coverartarchive.org",
  "archive.org"
];
function isHostAllowedForProxy(hostname, extraAllowedHost) {
  const lower = hostname.toLowerCase();
  if (isPrivateOrBlockedHost(lower)) return false;
  if (extraAllowedHost && lower === extraAllowedHost.toLowerCase()) return true;
  return MEDIA_HOST_ALLOWLIST.some(
    (allowed) => lower === allowed || lower.endsWith(`.${allowed}`)
  );
}
async function fetchJsonWithTimeout(url, timeoutMs = REQUEST_TIMEOUT_MS) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      signal: controller.signal,
      headers: {
        "User-Agent": "GrooveVault/1.0 (Discography Archiver)",
        Accept: "application/json"
      }
    });
    if (!res.ok) {
      throw new Error(`Upstream responded with status ${res.status}`);
    }
    return await res.json();
  } finally {
    clearTimeout(timer);
  }
}
function upgradeArtworkUrl(url) {
  if (!url) return "";
  return url.replace("http://", "https://").replace(/\/\d+x\d+bb\./i, "/600x600bb.");
}
async function searchOpenCatalogArtists(query) {
  const encoded = encodeURIComponent(query);
  const [artistData, albumData] = await Promise.all([
    fetchJsonWithTimeout(
      `https://itunes.apple.com/search?term=${encoded}&entity=musicArtist&limit=12`
    ),
    fetchJsonWithTimeout(
      `https://itunes.apple.com/search?term=${encoded}&entity=album&limit=40`
    )
  ]);
  const artworkByArtist = /* @__PURE__ */ new Map();
  for (const item of albumData.results || []) {
    if (!item.artistId) continue;
    const prev = artworkByArtist.get(item.artistId);
    const art = upgradeArtworkUrl(item.artworkUrl100 || item.artworkUrl60);
    if (!prev) {
      artworkByArtist.set(item.artistId, { art, count: 1 });
    } else {
      artworkByArtist.set(item.artistId, {
        art: prev.art || art,
        count: prev.count + 1
      });
    }
  }
  return (artistData.results || []).filter((r) => r.artistId && r.artistName).map((r) => {
    const id = r.artistId;
    const info = artworkByArtist.get(id);
    return {
      id: String(id),
      name: r.artistName,
      genre: r.primaryGenreName || "Music",
      source: "open-catalog",
      artworkUrl: info?.art || void 0,
      albumCount: info?.count,
      externalUrl: r.artistLinkUrl
    };
  });
}
async function fetchOpenCatalogDiscography(artistId) {
  if (!/^\d+$/.test(artistId)) {
    throw new Error("Invalid artist identifier.");
  }
  const [albumsRes, songsRes] = await Promise.all([
    fetchJsonWithTimeout(
      `https://itunes.apple.com/lookup?id=${artistId}&entity=album&limit=100`
    ),
    fetchJsonWithTimeout(
      `https://itunes.apple.com/lookup?id=${artistId}&entity=song&limit=200`
    )
  ]);
  const albumItems = albumsRes.results || [];
  const songItems = songsRes.results || [];
  const artistRow = albumItems.find((r) => r.wrapperType === "artist") || songItems.find((r) => r.wrapperType === "artist");
  if (!artistRow || !artistRow.artistName) {
    throw new Error("Artist not found in catalog.");
  }
  const artist = {
    id: String(artistRow.artistId || artistId),
    name: artistRow.artistName,
    genre: artistRow.primaryGenreName || "Music",
    source: "open-catalog",
    externalUrl: artistRow.artistLinkUrl
  };
  const albumsMap = /* @__PURE__ */ new Map();
  for (const col of albumItems) {
    if (col.wrapperType !== "collection" || !col.collectionId || !col.collectionName) continue;
    const id = String(col.collectionId);
    const trackCount = col.trackCount || 0;
    albumsMap.set(id, {
      id,
      title: col.collectionName,
      artistId: artist.id,
      artistName: col.artistName || artist.name,
      releaseDate: col.releaseDate || "",
      year: extractYear(col.releaseDate),
      genre: col.primaryGenreName || artist.genre,
      releaseType: classifyReleaseType(trackCount, col.collectionName),
      artworkUrl: upgradeArtworkUrl(col.artworkUrl100 || col.artworkUrl60),
      trackCount,
      discCount: 1,
      copyright: col.copyright,
      externalUrl: col.collectionViewUrl,
      tracks: []
    });
  }
  const seenTrackIds = /* @__PURE__ */ new Set();
  const addTrack = (song) => {
    if (song.wrapperType !== "track" || !song.trackId || !song.collectionId || !song.trackName) return;
    const tid = String(song.trackId);
    if (seenTrackIds.has(tid)) return;
    seenTrackIds.add(tid);
    const cid = String(song.collectionId);
    if (!albumsMap.has(cid)) {
      const colName = song.collectionName || "Untitled Release";
      albumsMap.set(cid, {
        id: cid,
        title: colName,
        artistId: artist.id,
        artistName: song.artistName || artist.name,
        releaseDate: song.releaseDate || "",
        year: extractYear(song.releaseDate),
        genre: song.primaryGenreName || artist.genre,
        releaseType: classifyReleaseType(song.trackCount || 1, colName),
        artworkUrl: upgradeArtworkUrl(song.artworkUrl100 || song.artworkUrl60),
        trackCount: song.trackCount || 1,
        discCount: song.discCount || 1,
        externalUrl: song.collectionViewUrl,
        tracks: []
      });
    }
    const album = albumsMap.get(cid);
    const preview = song.previewUrl ? song.previewUrl.replace("http://", "https://") : void 0;
    const ext = preview?.toLowerCase().includes(".mp3") ? "mp3" : "m4a";
    const track = {
      id: tid,
      title: song.trackName,
      artistName: song.artistName || artist.name,
      albumId: cid,
      albumTitle: album.title,
      trackNumber: song.trackNumber || album.tracks.length + 1,
      discNumber: song.discNumber || 1,
      durationMs: song.trackTimeMillis || 0,
      previewUrl: preview,
      downloadUrl: preview,
      explicit: song.trackExplicitness === "explicit",
      isPreview: true,
      fileExtension: ext
    };
    album.tracks.push(track);
    album.discCount = Math.max(album.discCount, track.discNumber);
  };
  for (const song of songItems) {
    addTrack(song);
  }
  const dedupedByKey = /* @__PURE__ */ new Map();
  for (const album of albumsMap.values()) {
    const normalizedTitle = album.title.toLowerCase().replace(/\s+/g, " ").trim();
    const key = `${album.artistName.toLowerCase()}::${normalizedTitle}::${album.year}`;
    const existing = dedupedByKey.get(key);
    if (!existing) {
      dedupedByKey.set(key, album);
    } else {
      const existingScore = existing.tracks.length * 10 + existing.trackCount;
      const nextScore = album.tracks.length * 10 + album.trackCount;
      if (nextScore > existingScore) {
        dedupedByKey.set(key, album);
      }
    }
  }
  const targetArtistLower = artist.name.toLowerCase();
  const albumsToHydrate = Array.from(dedupedByKey.values()).filter((a) => a.tracks.length < Math.min(a.trackCount || 1, 20)).sort((a, b) => {
    const aOwn = a.artistName.toLowerCase().includes(targetArtistLower) ? 1 : 0;
    const bOwn = b.artistName.toLowerCase().includes(targetArtistLower) ? 1 : 0;
    if (aOwn !== bOwn) return bOwn - aOwn;
    if (a.releaseType !== b.releaseType) {
      return a.releaseType === "album" ? -1 : b.releaseType === "album" ? 1 : 0;
    }
    return (b.year || "0").localeCompare(a.year || "0");
  }).slice(0, 24);
  const batchSize = 5;
  for (let i = 0; i < albumsToHydrate.length; i += batchSize) {
    const batch = albumsToHydrate.slice(i, i + batchSize);
    await Promise.allSettled(
      batch.map(async (album) => {
        try {
          const data = await fetchJsonWithTimeout(
            `https://itunes.apple.com/lookup?id=${album.id}&entity=song&limit=100`,
            7e3
          );
          for (const row of data.results || []) {
            addTrack(row);
          }
        } catch {
        }
      })
    );
  }
  const albums = Array.from(dedupedByKey.values()).map((album) => {
    album.tracks.sort((a, b) => {
      if (a.discNumber !== b.discNumber) return a.discNumber - b.discNumber;
      return a.trackNumber - b.trackNumber;
    });
    if (album.tracks.length > 0 && album.trackCount < album.tracks.length) {
      album.trackCount = album.tracks.length;
    }
    return album;
  }).sort((a, b) => {
    const aOwn = a.artistName.toLowerCase().includes(targetArtistLower) ? 1 : 0;
    const bOwn = b.artistName.toLowerCase().includes(targetArtistLower) ? 1 : 0;
    if (aOwn !== bOwn) return bOwn - aOwn;
    const dateA = a.releaseDate ? new Date(a.releaseDate).getTime() : 0;
    const dateB = b.releaseDate ? new Date(b.releaseDate).getTime() : 0;
    return dateB - dateA;
  });
  artist.artworkUrl = albums.find((a) => a.artworkUrl)?.artworkUrl;
  artist.albumCount = albums.length;
  return {
    artist,
    albums,
    fetchedAt: (/* @__PURE__ */ new Date()).toISOString(),
    sourceLabel: "Open Music Catalog"
  };
}
function normalizeCustomArtists(payload) {
  const arr = Array.isArray(payload) ? payload : payload && typeof payload === "object" ? payload.artists || payload.results || payload.data || [] : [];
  if (!Array.isArray(arr)) return [];
  return arr.map((raw) => {
    if (!raw || typeof raw !== "object") return null;
    const item = raw;
    const id = String(item.id ?? item.artistId ?? item.slug ?? "").trim();
    const name = String(item.name ?? item.artistName ?? item.title ?? "").trim();
    if (!id || !name) return null;
    return {
      id,
      name,
      genre: String(item.genre ?? item.primaryGenreName ?? "Music"),
      source: "open-catalog",
      artworkUrl: typeof item.artworkUrl === "string" ? item.artworkUrl : typeof item.image === "string" ? item.image : void 0,
      albumCount: typeof item.albumCount === "number" ? item.albumCount : void 0
    };
  }).filter((x) => x !== null);
}
function normalizeCustomDiscography(payload, artistId, baseUrl) {
  const obj = payload && typeof payload === "object" ? payload : {};
  const rawArtist = obj.artist && typeof obj.artist === "object" ? obj.artist : obj;
  const artistName = String(rawArtist.name ?? rawArtist.artistName ?? artistId);
  const artist = {
    id: String(rawArtist.id ?? artistId),
    name: artistName,
    genre: String(rawArtist.genre ?? "Music"),
    source: "open-catalog",
    artworkUrl: typeof rawArtist.artworkUrl === "string" ? rawArtist.artworkUrl : void 0
  };
  const rawAlbums = Array.isArray(obj.albums) ? obj.albums : Array.isArray(obj.releases) ? obj.releases : Array.isArray(obj.discography) ? obj.discography : [];
  const albums = rawAlbums.map((entry, idx) => {
    if (!entry || typeof entry !== "object") return null;
    const al = entry;
    const alId = String(al.id ?? `${artistId}-album-${idx + 1}`);
    const title = String(al.title ?? al.name ?? `Release ${idx + 1}`);
    const rawTracks = Array.isArray(al.tracks) ? al.tracks : [];
    const tracks = rawTracks.map((tr, tIdx) => {
      if (!tr || typeof tr !== "object") return null;
      const tk = tr;
      const audioUrl = typeof tk.downloadUrl === "string" ? tk.downloadUrl : typeof tk.url === "string" ? tk.url : typeof tk.previewUrl === "string" ? tk.previewUrl : void 0;
      const extMatch = audioUrl?.match(/\.([a-z0-9]{2,5})(?:[?#]|$)/i);
      return {
        id: String(tk.id ?? `${alId}-track-${tIdx + 1}`),
        title: String(tk.title ?? tk.name ?? `Track ${tIdx + 1}`),
        artistName: String(tk.artistName ?? artistName),
        albumId: alId,
        albumTitle: title,
        trackNumber: Number(tk.trackNumber ?? tIdx + 1),
        discNumber: Number(tk.discNumber ?? 1),
        durationMs: Number(tk.durationMs ?? (typeof tk.duration === "number" ? tk.duration * 1e3 : 0)),
        previewUrl: audioUrl,
        downloadUrl: audioUrl,
        fileExtension: extMatch ? extMatch[1].toLowerCase() : "mp3"
      };
    }).filter((x) => x !== null);
    const releaseDate = String(al.releaseDate ?? al.year ?? "");
    return {
      id: alId,
      title,
      artistId: artist.id,
      artistName,
      releaseDate,
      year: extractYear(releaseDate),
      genre: String(al.genre ?? artist.genre),
      releaseType: classifyReleaseType(tracks.length, title),
      artworkUrl: typeof al.artworkUrl === "string" ? al.artworkUrl : typeof al.cover === "string" ? al.cover : "",
      trackCount: tracks.length,
      discCount: tracks.reduce((m, t) => Math.max(m, t.discNumber), 1),
      tracks
    };
  }).filter((x) => x !== null);
  return {
    artist: { ...artist, albumCount: albums.length },
    albums,
    fetchedAt: (/* @__PURE__ */ new Date()).toISOString(),
    sourceLabel: "Kadhan Rocks Custom API",
    sourceUrl: baseUrl
  };
}
async function createServer() {
  const app = express();
  app.use(express.json({ limit: "1mb" }));
  app.get("/api/health", (_req, res) => {
    res.json({ ok: true, service: "groovevault" });
  });
  app.get("/api/piped/instances", async (_req, res) => {
    const instances = await getPipedInstancesList();
    res.json({ instances, defaultUrl: DEFAULT_PIPED_INSTANCE_URL });
  });
  app.post("/api/piped/test", async (req, res) => {
    const rawUrl = typeof req.body?.baseUrl === "string" ? req.body.baseUrl : "";
    const check = validateCustomApiUrl(rawUrl);
    if (!check.valid || !check.normalized) {
      res.status(400).json({ ok: false, error: check.error || "Invalid Piped instance URL." });
      return;
    }
    const started = Date.now();
    try {
      const probe = await fetchWithSafeRedirects(
        `${check.normalized}/search?q=test&filter=music_songs`,
        {
          timeoutMs: 8e3,
          headers: { Accept: "application/json", "User-Agent": "GrooveVault/1.0" }
        }
      );
      const elapsedMs = Date.now() - started;
      if (!probe.ok) {
        res.json({
          ok: false,
          status: probe.status,
          latencyMs: elapsedMs,
          message: `Instance responded with HTTP ${probe.status} (${elapsedMs} ms). Try another Piped instance.`
        });
        return;
      }
      const contentType = (probe.headers.get("content-type") || "").toLowerCase();
      if (!contentType.includes("json")) {
        res.json({
          ok: false,
          status: probe.status,
          latencyMs: elapsedMs,
          message: `Instance did not return JSON (${contentType || "unknown"}).`
        });
        return;
      }
      const data = await probe.json();
      const count = Array.isArray(data?.items) ? data.items.length : 0;
      if (!Array.isArray(data?.items)) {
        res.json({
          ok: false,
          status: probe.status,
          latencyMs: elapsedMs,
          message: "Instance responded, but search payload did not match Piped API format."
        });
        return;
      }
      res.json({
        ok: true,
        status: probe.status,
        latencyMs: elapsedMs,
        message: `Connected (${probe.status}) \u2014 returned ${count} songs in ${elapsedMs} ms.`
      });
    } catch (err) {
      res.status(502).json({
        ok: false,
        error: err instanceof Error ? `Could not reach Piped instance: ${err.message}` : "Connection failed."
      });
    }
  });
  const execFileAsync = promisify(execFile);
  let ytdlpCheckCache = null;
  const YTDLP_CACHE_TTL_MS = 60 * 1e3;
  const YTDLP_MAX_BYTES = 55 * 1024 * 1024;
  const detectYtDlp = async () => {
    if (ytdlpCheckCache && Date.now() - ytdlpCheckCache.checkedAt < YTDLP_CACHE_TTL_MS) {
      return { available: ytdlpCheckCache.available, version: ytdlpCheckCache.version };
    }
    try {
      const { stdout } = await execFileAsync("yt-dlp", ["--version"], {
        timeout: 4e3,
        windowsHide: true
      });
      const version = stdout.trim().slice(0, 40) || "unknown";
      ytdlpCheckCache = { available: true, version, checkedAt: Date.now() };
      return { available: true, version };
    } catch {
      ytdlpCheckCache = { available: false, checkedAt: Date.now() };
      return { available: false };
    }
  };
  const downloadWithYtDlp = async (params) => {
    const safeVideoId = params.videoId && /^[a-zA-Z0-9_-]{6,20}$/.test(params.videoId) ? params.videoId : "";
    const cleanedQuery = [params.artist || "", params.title || ""].join(" ").replace(/[\r\n\t]+/g, " ").replace(/\s+/g, " ").replace(/^-+/, "").trim().slice(0, 180);
    if (!safeVideoId && !cleanedQuery) {
      throw new Error("Missing valid videoId or track query for yt-dlp.");
    }
    const target = safeVideoId ? `https://www.youtube.com/watch?v=${safeVideoId}` : `ytsearch1:${cleanedQuery}`;
    const tmpDir = await fs.promises.mkdtemp(path.join(os.tmpdir(), "gv-ytdlp-"));
    try {
      const outTemplate = path.join(tmpDir, "track.%(ext)s");
      const args = [
        "--no-config",
        "--no-exec",
        "--no-playlist",
        "--no-warnings",
        "--no-progress",
        "--max-filesize",
        "55m",
        "--format",
        "bestaudio[ext=m4a]/bestaudio[ext=mp3]/bestaudio",
        "--output",
        outTemplate,
        "--",
        target
      ];
      await execFileAsync("yt-dlp", args, {
        timeout: 45e3,
        maxBuffer: 4 * 1024 * 1024,
        windowsHide: true
      });
      const files = await fs.promises.readdir(tmpDir);
      const audioFile = files.find((f) => !f.endsWith(".part") && !f.endsWith(".ytdl"));
      if (!audioFile) {
        throw new Error("yt-dlp did not produce an audio file.");
      }
      const fullPath = path.join(tmpDir, audioFile);
      const stat = await fs.promises.stat(fullPath);
      if (stat.size <= 0) {
        throw new Error("yt-dlp returned an empty audio file.");
      }
      if (stat.size > YTDLP_MAX_BYTES) {
        throw new Error("Audio track exceeds 55 MB size limit.");
      }
      const extRaw = path.extname(audioFile).replace(".", "").toLowerCase();
      const fileExtension = ["m4a", "mp3", "webm", "ogg", "opus"].includes(extRaw) ? extRaw === "opus" ? "ogg" : extRaw : "m4a";
      const mimeType = fileExtension === "m4a" ? "audio/mp4" : fileExtension === "mp3" ? "audio/mpeg" : fileExtension === "webm" ? "audio/webm" : "audio/ogg";
      const buffer = await fs.promises.readFile(fullPath);
      return { buffer, mimeType, fileExtension, title: params.title };
    } catch (err) {
      const stderrText = err && typeof err === "object" && "stderr" in err ? String(err.stderr || "") : "";
      const combined = `${err instanceof Error ? err.message : ""} ${stderrText}`.toLowerCase();
      if (combined.includes("sign in to confirm") || combined.includes("not a bot")) {
        throw new Error(
          "YouTube blocked yt-dlp on this server IP (bot verification required). Run GrooveVault locally with yt-dlp installed for full-song downloads."
        );
      }
      throw new Error(
        err instanceof Error ? `yt-dlp failed: ${err.message.split("\n")[0]}` : "yt-dlp failed."
      );
    } finally {
      await fs.promises.rm(tmpDir, { recursive: true, force: true }).catch(() => {
      });
    }
  };
  app.get("/api/ytdlp/status", async (_req, res) => {
    const info = await detectYtDlp();
    res.json({
      available: info.available,
      version: info.version,
      reason: info.available ? "yt-dlp is installed on this server and will be used as a fallback when Piped fails." : "yt-dlp is not installed on this server."
    });
  });
  app.get("/api/piped/resolve", async (req, res) => {
    const videoId = typeof req.query.videoId === "string" ? req.query.videoId.trim() : "";
    const artist = typeof req.query.artist === "string" ? req.query.artist.trim().slice(0, 160) : "";
    const title = typeof req.query.title === "string" ? req.query.title.trim().slice(0, 200) : "";
    const durationMs = Number(req.query.durationMs) || 0;
    const preferredInstance = typeof req.query.instance === "string" && req.query.instance.trim() ? req.query.instance.trim() : DEFAULT_PIPED_INSTANCE_URL;
    const autoFailover = req.query.failover !== "0";
    try {
      const resolved = await resolvePipedAudioStream({
        videoId: videoId || void 0,
        artist,
        title,
        durationMs: durationMs > 0 ? durationMs : void 0,
        preferredInstance,
        autoFailover
      });
      const streamParams = new URLSearchParams({
        videoId: resolved.videoId,
        instance: resolved.instance,
        failover: autoFailover ? "1" : "0"
      });
      res.json({
        ok: true,
        videoId: resolved.videoId,
        title: resolved.title,
        uploader: resolved.uploader,
        durationSec: resolved.durationSec,
        instance: resolved.instance,
        mimeType: resolved.mimeType,
        fileExtension: resolved.fileExtension,
        bitrate: resolved.bitrate,
        quality: resolved.quality,
        proxyUrl: `/api/piped/stream?${streamParams.toString()}`
      });
    } catch (err) {
      const ytdlp = await detectYtDlp();
      if (ytdlp.available && (videoId || artist || title)) {
        const streamParams = new URLSearchParams({
          failover: autoFailover ? "1" : "0",
          engine: "ytdlp"
        });
        if (videoId) streamParams.set("videoId", videoId);
        if (artist) streamParams.set("artist", artist);
        if (title) streamParams.set("title", title);
        res.json({
          ok: true,
          videoId: videoId || void 0,
          instance: "yt-dlp (local server)",
          mimeType: "audio/mp4",
          fileExtension: "m4a",
          quality: "Best Audio (yt-dlp)",
          proxyUrl: `/api/piped/stream?${streamParams.toString()}`
        });
        return;
      }
      res.status(502).json({
        ok: false,
        error: err instanceof Error ? err.message : "Unable to resolve full audio via Piped."
      });
    }
  });
  app.get("/api/piped/stream", async (req, res) => {
    const videoId = typeof req.query.videoId === "string" ? req.query.videoId.trim() : "";
    const artist = typeof req.query.artist === "string" ? req.query.artist.trim().slice(0, 160) : "";
    const title = typeof req.query.title === "string" ? req.query.title.trim().slice(0, 200) : "";
    const durationMs = Number(req.query.durationMs) || 0;
    const preferredInstance = typeof req.query.instance === "string" && req.query.instance.trim() ? req.query.instance.trim() : DEFAULT_PIPED_INSTANCE_URL;
    const autoFailover = req.query.failover !== "0";
    const isDownload = req.query.download === "1";
    const forceYtDlp = req.query.engine === "ytdlp";
    const serveViaYtDlp = async (fallbackReason) => {
      const ytdlp = await detectYtDlp();
      if (!ytdlp.available) return false;
      try {
        const result = await downloadWithYtDlp({ videoId, artist, title });
        res.setHeader("X-Piped-Extension", result.fileExtension);
        res.setHeader("X-Piped-Quality", "Best Audio (yt-dlp)");
        res.setHeader("X-Piped-Instance", "yt-dlp");
        res.setHeader("Content-Type", result.mimeType);
        res.setHeader("Content-Length", String(result.buffer.byteLength));
        res.setHeader("Cache-Control", "no-store");
        res.send(result.buffer);
        return true;
      } catch (ytErr) {
        const ytMsg = ytErr instanceof Error ? ytErr.message : "yt-dlp failed.";
        res.status(502).json({
          error: fallbackReason ? `${fallbackReason} (${ytMsg})` : ytMsg
        });
        return true;
      }
    };
    if (forceYtDlp) {
      const handled = await serveViaYtDlp();
      if (!handled) {
        res.status(501).json({ error: "yt-dlp is not installed on this server." });
      }
      return;
    }
    let resolved;
    try {
      resolved = await resolvePipedAudioStream({
        videoId: videoId || void 0,
        artist,
        title,
        durationMs: durationMs > 0 ? durationMs : void 0,
        preferredInstance,
        autoFailover
      });
    } catch (err) {
      const pipedMsg = err instanceof Error ? err.message : "Failed to resolve Piped audio stream.";
      const handled = await serveViaYtDlp(pipedMsg);
      if (!handled) {
        res.status(502).json({ error: pipedMsg });
      }
      return;
    }
    const fetchUpstreamAudio = async (streamUrl) => {
      const headers = {
        "User-Agent": "GrooveVault/1.0 (Discography Archiver)",
        Accept: "audio/*,*/*;q=0.8"
      };
      if (!isDownload && typeof req.headers.range === "string" && req.headers.range.trim()) {
        headers.Range = req.headers.range;
      }
      return await fetchWithSafeRedirects(streamUrl, {
        timeoutMs: 25e3,
        maxHops: 3,
        headers
      });
    };
    try {
      let upstream = await fetchUpstreamAudio(resolved.audioUrl);
      if (!upstream.ok && [403, 404, 410].includes(upstream.status)) {
        resolved = await resolvePipedAudioStream({
          videoId: resolved.videoId,
          preferredInstance: resolved.instance,
          autoFailover,
          forceRefresh: true
        });
        upstream = await fetchUpstreamAudio(resolved.audioUrl);
      }
      if (!upstream.ok && upstream.status !== 206) {
        res.status(502).json({
          error: `Piped audio host returned HTTP ${upstream.status}.`
        });
        return;
      }
      const contentType = (upstream.headers.get("content-type") || resolved.mimeType || "audio/mp4").toLowerCase();
      const safeTypes = ["audio/", "application/octet-stream", "video/mp4", "video/webm"];
      if (!safeTypes.some((prefix) => contentType.startsWith(prefix))) {
        res.status(415).json({ error: "Upstream Piped stream returned an unsupported content type." });
        return;
      }
      const contentLength = Number(upstream.headers.get("content-length") || 0);
      if (isDownload && contentLength > MAX_PROXY_BYTES) {
        res.status(413).json({ error: "Audio track exceeds 60 MB size limit." });
        return;
      }
      res.setHeader("X-Piped-Video-Id", resolved.videoId);
      res.setHeader("X-Piped-Extension", resolved.fileExtension);
      res.setHeader("X-Piped-Bitrate", String(resolved.bitrate || 0));
      res.setHeader("X-Piped-Quality", resolved.quality);
      res.setHeader("X-Piped-Instance", resolved.instance);
      res.setHeader("Content-Type", contentType.startsWith("audio/") ? contentType : resolved.mimeType);
      if (isDownload) {
        const arrayBuffer = await upstream.arrayBuffer();
        if (arrayBuffer.byteLength > MAX_PROXY_BYTES) {
          res.status(413).json({ error: "Audio track exceeds 60 MB size limit." });
          return;
        }
        res.setHeader("Content-Length", String(arrayBuffer.byteLength));
        res.setHeader("Cache-Control", "no-store");
        res.send(Buffer.from(arrayBuffer));
        return;
      }
      res.status(upstream.status);
      const acceptRanges = upstream.headers.get("accept-ranges") || "bytes";
      res.setHeader("Accept-Ranges", acceptRanges);
      const contentRange = upstream.headers.get("content-range");
      if (contentRange) res.setHeader("Content-Range", contentRange);
      if (contentLength > 0) res.setHeader("Content-Length", String(contentLength));
      res.setHeader("Cache-Control", "no-store");
      if (!upstream.body) {
        res.end();
        return;
      }
      const nodeStream = Readable.fromWeb(upstream.body);
      req.on("close", () => {
        nodeStream.destroy();
      });
      nodeStream.on("error", () => {
        if (!res.headersSent) {
          res.status(502).json({ error: "Stream interrupted." });
        } else {
          res.end();
        }
      });
      nodeStream.pipe(res);
    } catch (err) {
      if (!res.headersSent) {
        res.status(502).json({
          error: err instanceof Error ? `Piped audio stream error: ${err.message}` : "Piped audio stream error."
        });
      }
    }
  });
  const invidiousInstancesCache = {
    fetchedAt: 0,
    instances: [...DEFAULT_INVIDIOUS_INSTANCES]
  };
  const invidiousMatchCache = /* @__PURE__ */ new Map();
  const invidiousStreamCache = /* @__PURE__ */ new Map();
  const loadInvidiousInstances = async () => {
    if (Date.now() - invidiousInstancesCache.fetchedAt < 30 * 60 * 1e3 && invidiousInstancesCache.instances.length > 0) {
      return invidiousInstancesCache.instances;
    }
    try {
      const res = await fetchWithSafeRedirects("https://api.invidious.io/instances.json", {
        timeoutMs: 6e3,
        headers: { Accept: "application/json", "User-Agent": "GrooveVault/1.0" }
      });
      if (res.ok) {
        const json = await res.json();
        const parsed = parseInvidiousInstancesList(json);
        const merged = [...DEFAULT_INVIDIOUS_INSTANCES];
        for (const inst of parsed) {
          if (!merged.some((m) => m.apiUrl === inst.apiUrl)) {
            merged.push(inst);
          }
        }
        invidiousInstancesCache.instances = merged.slice(0, 20);
        invidiousInstancesCache.fetchedAt = Date.now();
      }
    } catch {
    }
    return invidiousInstancesCache.instances;
  };
  const buildCandidateInvidiousInstances = async (preferred, autoFailover) => {
    const check = validateCustomApiUrl(preferred);
    if (!check.valid || !check.normalized) {
      throw new Error(check.error || "Invalid Invidious instance URL.");
    }
    const candidates = [check.normalized];
    if (autoFailover) {
      const list = await loadInvidiousInstances();
      for (const inst of list) {
        if (!candidates.includes(inst.apiUrl)) {
          candidates.push(inst.apiUrl);
        }
        if (candidates.length >= 6) break;
      }
    }
    return candidates;
  };
  const searchInvidiousOnInstance = async (baseUrl, query) => {
    const res = await fetchWithSafeRedirects(
      `${baseUrl}/api/v1/search?q=${encodeURIComponent(query)}&type=video`,
      {
        timeoutMs: 7e3,
        headers: { Accept: "application/json", "User-Agent": "GrooveVault/1.0" }
      }
    );
    if (!res.ok) {
      throw new Error(`HTTP ${res.status}`);
    }
    const data = await res.json();
    return Array.isArray(data) ? data : [];
  };
  const resolveInvidiousAudioStream = async (params) => {
    const instances = await buildCandidateInvidiousInstances(
      params.preferredInstance,
      params.autoFailover
    );
    const matchKey = `${(params.artist || "").toLowerCase()}::${(params.title || "").toLowerCase()}::${Math.round((params.durationMs || 0) / 1e3)}`;
    if (!params.forceRefresh && params.videoId) {
      const cached = invidiousStreamCache.get(params.videoId);
      if (cached && cached.expiresAt > Date.now()) return cached;
    } else if (!params.forceRefresh && matchKey.length > 4) {
      const match = invidiousMatchCache.get(matchKey);
      if (match && match.expiresAt > Date.now()) {
        const cached = invidiousStreamCache.get(match.videoId);
        if (cached && cached.expiresAt > Date.now()) return cached;
      }
    }
    const errors = [];
    const searchQuery = [params.artist || "", params.title || ""].join(" ").trim();
    for (const baseUrl of instances) {
      try {
        let videoId = params.videoId && /^[a-zA-Z0-9_-]{6,20}$/.test(params.videoId) ? params.videoId : "";
        if (!videoId) {
          if (!searchQuery) throw new Error("Missing artist/title query.");
          const items = await searchInvidiousOnInstance(baseUrl, searchQuery);
          let bestId = "";
          let bestScore = -Infinity;
          for (const item of items) {
            const score = scoreInvidiousSearchCandidate(item, {
              artist: params.artist || "",
              title: params.title || "",
              durationMs: params.durationMs
            });
            const cid = extractInvidiousVideoId(item);
            if (cid && score > bestScore) {
              bestScore = score;
              bestId = cid;
            }
          }
          if (!bestId || bestScore < 10) throw new Error("No matching track found");
          videoId = bestId;
        }
        const streamRes = await fetchWithSafeRedirects(
          `${baseUrl}/api/v1/videos/${encodeURIComponent(videoId)}`,
          {
            timeoutMs: 8e3,
            headers: { Accept: "application/json", "User-Agent": "GrooveVault/1.0" }
          }
        );
        if (!streamRes.ok) throw new Error(`HTTP ${streamRes.status}`);
        const payload = await streamRes.json();
        const selected = pickBestInvidiousAudioStream(payload.adaptiveFormats || []);
        if (!selected) throw new Error("No playable audio stream returned");
        const entry = {
          videoId,
          audioUrl: selected.url,
          mimeType: selected.mimeType,
          fileExtension: selected.fileExtension,
          bitrate: selected.bitrate,
          quality: selected.quality,
          instance: baseUrl,
          title: payload.title,
          uploader: payload.author,
          durationSec: payload.lengthSeconds,
          expiresAt: Date.now() + 25 * 60 * 1e3
        };
        if (invidiousMatchCache.size >= MAX_CACHE_ENTRIES) {
          const firstKey = invidiousMatchCache.keys().next().value;
          if (firstKey) invidiousMatchCache.delete(firstKey);
        }
        if (invidiousStreamCache.size >= MAX_CACHE_ENTRIES) {
          const firstKey = invidiousStreamCache.keys().next().value;
          if (firstKey) invidiousStreamCache.delete(firstKey);
        }
        invidiousStreamCache.set(videoId, entry);
        if (!params.videoId && matchKey.length > 4) {
          invidiousMatchCache.set(matchKey, { videoId, expiresAt: Date.now() + 6 * 60 * 60 * 1e3 });
        }
        return entry;
      } catch (err) {
        const msg = err instanceof Error ? err.message : "unreachable";
        errors.push(`${new URL(baseUrl).hostname}: ${msg}`);
      }
    }
    throw new Error(
      `Could not find a working Invidious match (${errors.slice(0, 3).join("; ")}${errors.length > 3 ? "; ..." : ""}). Try switching instances in Settings.`
    );
  };
  app.get("/api/invidious/instances", async (_req, res) => {
    const instances = await loadInvidiousInstances();
    res.json({ instances });
  });
  app.post("/api/invidious/test", async (req, res) => {
    const rawUrl = typeof req.body?.baseUrl === "string" ? req.body.baseUrl : "";
    const check = validateCustomApiUrl(rawUrl);
    if (!check.valid || !check.normalized) {
      res.status(400).json({ ok: false, error: check.error || "Invalid Invidious instance URL." });
      return;
    }
    const startedAt = Date.now();
    try {
      const probe = await fetchWithSafeRedirects(
        `${check.normalized}/api/v1/search?q=daft+punk&type=video`,
        {
          timeoutMs: 7e3,
          headers: { Accept: "application/json", "User-Agent": "GrooveVault/1.0" }
        }
      );
      const latencyMs = Date.now() - startedAt;
      if (!probe.ok) {
        res.json({
          ok: false,
          status: probe.status,
          latencyMs,
          message: `Instance responded with HTTP ${probe.status} (${latencyMs} ms). Try another Invidious instance.`
        });
        return;
      }
      const data = await probe.json().catch(() => null);
      if (!Array.isArray(data)) {
        res.json({
          ok: false,
          status: probe.status,
          latencyMs,
          message: "Instance responded, but its /api/v1/search API did not return JSON results."
        });
        return;
      }
      res.json({
        ok: true,
        status: probe.status,
        latencyMs,
        message: `Connected (${latencyMs} ms \xB7 ${data.length} results). Invidious instance is ready.`
      });
    } catch (err) {
      res.status(502).json({
        ok: false,
        error: err instanceof Error ? `Could not reach Invidious instance: ${err.message}` : "Invidious connection failed."
      });
    }
  });
  app.get("/api/invidious/resolve", async (req, res) => {
    const videoId = typeof req.query.videoId === "string" ? req.query.videoId.trim() : "";
    const artist = typeof req.query.artist === "string" ? req.query.artist.trim().slice(0, 160) : "";
    const title = typeof req.query.title === "string" ? req.query.title.trim().slice(0, 200) : "";
    const durationMs = Number(req.query.durationMs) || 0;
    const preferredInstance = typeof req.query.instance === "string" && req.query.instance.trim() ? req.query.instance.trim() : DEFAULT_INVIDIOUS_INSTANCE_URL;
    const autoFailover = req.query.failover !== "0";
    try {
      const resolved = await resolveInvidiousAudioStream({
        videoId: videoId || void 0,
        artist,
        title,
        durationMs: durationMs > 0 ? durationMs : void 0,
        preferredInstance,
        autoFailover
      });
      const streamParams = new URLSearchParams({
        videoId: resolved.videoId,
        instance: resolved.instance,
        failover: autoFailover ? "1" : "0"
      });
      res.json({
        ok: true,
        videoId: resolved.videoId,
        title: resolved.title,
        uploader: resolved.uploader,
        durationSec: resolved.durationSec,
        instance: resolved.instance,
        mimeType: resolved.mimeType,
        fileExtension: resolved.fileExtension,
        bitrate: resolved.bitrate,
        quality: resolved.quality,
        proxyUrl: `/api/invidious/stream?${streamParams.toString()}`
      });
    } catch (err) {
      const ytdlp = await detectYtDlp();
      if (ytdlp.available && (videoId || artist || title)) {
        const streamParams = new URLSearchParams({
          failover: autoFailover ? "1" : "0",
          engine: "ytdlp"
        });
        if (videoId) streamParams.set("videoId", videoId);
        if (artist) streamParams.set("artist", artist);
        if (title) streamParams.set("title", title);
        res.json({
          ok: true,
          videoId: videoId || void 0,
          instance: "yt-dlp (local server)",
          mimeType: "audio/mp4",
          fileExtension: "m4a",
          quality: "Best Audio (yt-dlp)",
          proxyUrl: `/api/piped/stream?${streamParams.toString()}`
        });
        return;
      }
      res.status(502).json({
        ok: false,
        error: err instanceof Error ? err.message : "Unable to resolve full audio via Invidious."
      });
    }
  });
  app.get("/api/invidious/stream", async (req, res) => {
    const videoId = typeof req.query.videoId === "string" ? req.query.videoId.trim() : "";
    const artist = typeof req.query.artist === "string" ? req.query.artist.trim().slice(0, 160) : "";
    const title = typeof req.query.title === "string" ? req.query.title.trim().slice(0, 200) : "";
    const durationMs = Number(req.query.durationMs) || 0;
    const preferredInstance = typeof req.query.instance === "string" && req.query.instance.trim() ? req.query.instance.trim() : DEFAULT_INVIDIOUS_INSTANCE_URL;
    const autoFailover = req.query.failover !== "0";
    const isDownload = req.query.download === "1";
    let resolved;
    try {
      resolved = await resolveInvidiousAudioStream({
        videoId: videoId || void 0,
        artist,
        title,
        durationMs: durationMs > 0 ? durationMs : void 0,
        preferredInstance,
        autoFailover
      });
    } catch (err) {
      const invMsg = err instanceof Error ? err.message : "Failed to resolve Invidious audio stream.";
      const ytdlp = await detectYtDlp();
      if (ytdlp.available) {
        try {
          const result = await downloadWithYtDlp({ videoId, artist, title });
          res.setHeader("X-Invidious-Extension", result.fileExtension);
          res.setHeader("X-Invidious-Quality", "Best Audio (yt-dlp)");
          res.setHeader("X-Invidious-Instance", "yt-dlp");
          res.setHeader("Content-Type", result.mimeType);
          res.setHeader("Content-Length", String(result.buffer.byteLength));
          res.setHeader("Cache-Control", "no-store");
          res.send(result.buffer);
          return;
        } catch (ytErr) {
          const ytMsg = ytErr instanceof Error ? ytErr.message : "yt-dlp failed.";
          res.status(502).json({ error: `${invMsg} (${ytMsg})` });
          return;
        }
      }
      res.status(502).json({ error: invMsg });
      return;
    }
    const fetchUpstreamAudio = async (streamUrl) => {
      const headers = {
        "User-Agent": "GrooveVault/1.0 (Discography Archiver)",
        Accept: "audio/*,*/*;q=0.8"
      };
      if (!isDownload && typeof req.headers.range === "string" && req.headers.range.trim()) {
        headers.Range = req.headers.range;
      }
      return await fetchWithSafeRedirects(streamUrl, {
        timeoutMs: 25e3,
        maxHops: 3,
        headers
      });
    };
    try {
      let upstream = await fetchUpstreamAudio(resolved.audioUrl);
      if (!upstream.ok && [403, 404, 410].includes(upstream.status)) {
        resolved = await resolveInvidiousAudioStream({
          videoId: resolved.videoId,
          preferredInstance: resolved.instance,
          autoFailover,
          forceRefresh: true
        });
        upstream = await fetchUpstreamAudio(resolved.audioUrl);
      }
      if (!upstream.ok && upstream.status !== 206) {
        res.status(502).json({ error: `Invidious audio host returned HTTP ${upstream.status}.` });
        return;
      }
      const contentType = (upstream.headers.get("content-type") || resolved.mimeType || "audio/mp4").toLowerCase();
      const safeTypes = ["audio/", "application/octet-stream", "video/mp4", "video/webm"];
      if (!safeTypes.some((prefix) => contentType.startsWith(prefix))) {
        res.status(415).json({ error: "Upstream Invidious stream returned an unsupported content type." });
        return;
      }
      const contentLength = Number(upstream.headers.get("content-length") || 0);
      if (isDownload && contentLength > MAX_PROXY_BYTES) {
        res.status(413).json({ error: "Audio track exceeds 60 MB size limit." });
        return;
      }
      res.setHeader("X-Invidious-Video-Id", resolved.videoId);
      res.setHeader("X-Invidious-Extension", resolved.fileExtension);
      res.setHeader("X-Invidious-Bitrate", String(resolved.bitrate || 0));
      res.setHeader("X-Invidious-Quality", resolved.quality);
      res.setHeader("X-Invidious-Instance", resolved.instance);
      res.setHeader("Content-Type", contentType.startsWith("audio/") ? contentType : resolved.mimeType);
      if (isDownload) {
        const arrayBuffer = await upstream.arrayBuffer();
        if (arrayBuffer.byteLength > MAX_PROXY_BYTES) {
          res.status(413).json({ error: "Audio track exceeds 60 MB size limit." });
          return;
        }
        res.setHeader("Content-Length", String(arrayBuffer.byteLength));
        res.setHeader("Cache-Control", "no-store");
        res.send(Buffer.from(arrayBuffer));
        return;
      }
      res.status(upstream.status);
      res.setHeader("Accept-Ranges", upstream.headers.get("accept-ranges") || "bytes");
      const contentRange = upstream.headers.get("content-range");
      if (contentRange) res.setHeader("Content-Range", contentRange);
      if (contentLength > 0) res.setHeader("Content-Length", String(contentLength));
      res.setHeader("Cache-Control", "no-store");
      if (!upstream.body) {
        res.end();
        return;
      }
      const nodeStream = Readable.fromWeb(upstream.body);
      req.on("close", () => nodeStream.destroy());
      nodeStream.on("error", () => {
        if (!res.headersSent) res.status(502).json({ error: "Stream interrupted." });
        else res.end();
      });
      nodeStream.pipe(res);
    } catch (err) {
      if (!res.headersSent) {
        res.status(502).json({
          error: err instanceof Error ? `Invidious audio stream error: ${err.message}` : "Invidious audio stream error."
        });
      }
    }
  });
  app.post("/api/test-endpoint", async (req, res) => {
    const rawUrl = typeof req.body?.baseUrl === "string" ? req.body.baseUrl : "";
    const check = validateCustomApiUrl(rawUrl);
    if (!check.valid || !check.normalized) {
      res.status(400).json({ ok: false, error: check.error || "Invalid endpoint URL." });
      return;
    }
    try {
      const probe = await fetchWithSafeRedirects(`${check.normalized}/search?q=rock`, {
        timeoutMs: 7e3,
        headers: { Accept: "application/json", "User-Agent": "GrooveVault/1.0" }
      });
      res.json({
        ok: probe.ok,
        status: probe.status,
        message: probe.ok ? `Connected (${probe.status}). Custom endpoint responded successfully.` : `Endpoint reached but returned HTTP ${probe.status}.`
      });
    } catch (err) {
      res.status(502).json({
        ok: false,
        error: err instanceof Error ? `Could not reach endpoint: ${err.message}` : "Connection failed."
      });
    }
  });
  app.get("/api/search", async (req, res) => {
    const q = typeof req.query.q === "string" ? req.query.q.trim() : "";
    if (!q || q.length > 120) {
      res.status(400).json({ error: "Provide a search query between 1 and 120 characters." });
      return;
    }
    const customBaseRaw = typeof req.query.customBase === "string" ? req.query.customBase.trim() : "";
    if (customBaseRaw) {
      const check = validateCustomApiUrl(customBaseRaw);
      if (!check.valid || !check.normalized) {
        res.status(400).json({ error: check.error || "Invalid custom API URL." });
        return;
      }
      try {
        const data = await fetchJsonWithTimeout(
          `${check.normalized}/search?q=${encodeURIComponent(q)}`
        );
        const artists = normalizeCustomArtists(data);
        res.json({ artists, sourceLabel: "Kadhan Rocks Custom API" });
        return;
      } catch (err) {
        res.status(502).json({
          error: err instanceof Error ? `Custom Kadhan Rocks API error: ${err.message}` : "Failed to reach custom API."
        });
        return;
      }
    }
    try {
      const artists = await searchOpenCatalogArtists(q);
      res.json({ artists, sourceLabel: "Open Music Catalog" });
    } catch (err) {
      res.status(502).json({
        error: err instanceof Error ? `Catalog search failed: ${err.message}` : "Catalog search failed."
      });
    }
  });
  app.get("/api/artist/:id/discography", async (req, res) => {
    const artistId = (req.params.id || "").trim();
    if (!artistId || artistId.length > 120 || !/^[a-zA-Z0-9_-]+$/.test(artistId)) {
      res.status(400).json({ error: "Invalid artist identifier." });
      return;
    }
    const customBaseRaw = typeof req.query.customBase === "string" ? req.query.customBase.trim() : "";
    if (customBaseRaw) {
      const check = validateCustomApiUrl(customBaseRaw);
      if (!check.valid || !check.normalized) {
        res.status(400).json({ error: check.error || "Invalid custom API URL." });
        return;
      }
      try {
        const data = await fetchJsonWithTimeout(
          `${check.normalized}/artist/${encodeURIComponent(artistId)}/discography`
        );
        res.json(normalizeCustomDiscography(data, artistId, check.normalized));
        return;
      } catch (err) {
        res.status(502).json({
          error: err instanceof Error ? `Custom Kadhan Rocks API error: ${err.message}` : "Failed to scrape discography from custom endpoint."
        });
        return;
      }
    }
    try {
      const discography = await fetchOpenCatalogDiscography(artistId);
      if (req.query.mode === "piped") {
        discography.sourceLabel = "Open Music Catalog + Piped Audio";
      } else if (req.query.mode === "invidious") {
        discography.sourceLabel = "Open Music Catalog + Invidious Audio";
      }
      res.json(discography);
    } catch (err) {
      res.status(502).json({
        error: err instanceof Error ? `Failed to fetch discography: ${err.message}` : "Failed to fetch discography."
      });
    }
  });
  app.get("/api/search-tracks", async (req, res) => {
    const q = typeof req.query.q === "string" ? req.query.q.trim() : "";
    if (!q || q.length > 120) {
      res.status(400).json({ error: "Provide a search query between 1 and 120 characters." });
      return;
    }
    const customBaseRaw = typeof req.query.customBase === "string" ? req.query.customBase.trim() : "";
    if (customBaseRaw) {
      const check = validateCustomApiUrl(customBaseRaw);
      if (!check.valid || !check.normalized) {
        res.status(400).json({ error: check.error || "Invalid custom API URL." });
        return;
      }
      try {
        const data = await fetchJsonWithTimeout(
          `${check.normalized}/search/tracks?q=${encodeURIComponent(q)}`
        );
        const arr = Array.isArray(data) ? data : data && typeof data === "object" ? data.tracks || data.results || data.data || [] : [];
        const tracks = (Array.isArray(arr) ? arr : []).map((raw, idx) => {
          if (!raw || typeof raw !== "object") return null;
          const tk = raw;
          const audioUrl = typeof tk.downloadUrl === "string" ? tk.downloadUrl : typeof tk.url === "string" ? tk.url : typeof tk.previewUrl === "string" ? tk.previewUrl : void 0;
          const extMatch = audioUrl?.match(/\.([a-z0-9]{2,5})(?:[?#]|$)/i);
          const title = String(tk.title ?? tk.name ?? "").trim();
          if (!title) return null;
          return {
            id: String(tk.id ?? `custom-track-${idx + 1}`),
            title,
            artistName: String(tk.artistName ?? tk.artist ?? "Unknown Artist"),
            albumId: String(tk.albumId ?? `custom-album-${idx + 1}`),
            albumTitle: String(tk.albumTitle ?? tk.album ?? "Single"),
            trackNumber: Number(tk.trackNumber ?? 1),
            discNumber: Number(tk.discNumber ?? 1),
            durationMs: Number(tk.durationMs ?? (typeof tk.duration === "number" ? tk.duration * 1e3 : 0)),
            previewUrl: audioUrl,
            downloadUrl: audioUrl,
            artworkUrl: typeof tk.artworkUrl === "string" ? tk.artworkUrl : typeof tk.cover === "string" ? tk.cover : void 0,
            isPreview: false,
            fileExtension: extMatch ? extMatch[1].toLowerCase() : "mp3"
          };
        }).filter((x) => x !== null);
        res.json({ tracks, sourceLabel: "Kadhan Rocks Custom API" });
        return;
      } catch (err) {
        res.status(502).json({
          error: err instanceof Error ? `Custom Kadhan Rocks API error: ${err.message}` : "Failed to search tracks on custom endpoint."
        });
        return;
      }
    }
    if (req.query.mode === "piped") {
      const preferredInstance = typeof req.query.instance === "string" && req.query.instance.trim() ? req.query.instance.trim() : DEFAULT_PIPED_INSTANCE_URL;
      const autoFailover = req.query.failover !== "0";
      try {
        const instances = await buildCandidatePipedInstances(preferredInstance, autoFailover);
        const errors = [];
        for (const baseUrl of instances) {
          try {
            let items = await searchPipedOnInstance(baseUrl, q, "music_songs");
            if (items.length === 0) {
              items = await searchPipedOnInstance(baseUrl, q, "videos");
            }
            const tracks = items.filter((item) => (item.type || "stream").toLowerCase() === "stream" && !item.isShort).map((item) => {
              const videoId = extractPipedVideoId(item);
              if (!videoId || !item.title) return null;
              const streamParams = new URLSearchParams({
                videoId,
                instance: baseUrl,
                failover: autoFailover ? "1" : "0"
              });
              const streamUrl = `/api/piped/stream?${streamParams.toString()}`;
              return {
                id: `piped-${videoId}`,
                title: item.title,
                artistName: (item.uploaderName || item.author || "Unknown Artist").replace(/\s*-\s*Topic$/i, ""),
                albumId: `piped-${videoId}`,
                albumTitle: "Piped Full Audio",
                trackNumber: 1,
                discNumber: 1,
                durationMs: typeof item.duration === "number" && item.duration > 0 ? item.duration * 1e3 : 0,
                previewUrl: streamUrl,
                downloadUrl: `${streamUrl}&download=1`,
                artworkUrl: typeof item.thumbnail === "string" ? item.thumbnail : void 0,
                isPreview: false,
                pipedVideoId: videoId,
                sourceType: "piped",
                fileExtension: "m4a"
              };
            }).filter((x) => x !== null).slice(0, 24);
            res.json({
              tracks,
              sourceLabel: "Piped Full Audio",
              instance: baseUrl
            });
            return;
          } catch (err) {
            const msg = err instanceof Error ? err.message : "unreachable";
            errors.push(`${new URL(baseUrl).hostname}: ${msg}`);
          }
        }
        res.status(502).json({
          error: `Piped song search failed (${errors.slice(0, 3).join("; ")}${errors.length > 3 ? "; ..." : ""}). Try switching instances in Settings.`
        });
        return;
      } catch (err) {
        res.status(400).json({
          error: err instanceof Error ? err.message : "Invalid Piped configuration."
        });
        return;
      }
    }
    if (req.query.mode === "invidious") {
      const preferredInstance = typeof req.query.instance === "string" && req.query.instance.trim() ? req.query.instance.trim() : DEFAULT_INVIDIOUS_INSTANCE_URL;
      const autoFailover = req.query.failover !== "0";
      try {
        const instances = await buildCandidateInvidiousInstances(preferredInstance, autoFailover);
        const errors = [];
        for (const baseUrl of instances) {
          try {
            const items = await searchInvidiousOnInstance(baseUrl, q);
            const tracks = items.filter((item) => (item.type || "video").toLowerCase() === "video" && !item.liveNow).map((item) => {
              const videoId = extractInvidiousVideoId(item);
              if (!videoId || !item.title) return null;
              const streamParams = new URLSearchParams({
                videoId,
                instance: baseUrl,
                failover: autoFailover ? "1" : "0"
              });
              const streamUrl = `/api/invidious/stream?${streamParams.toString()}`;
              const thumb = item.videoThumbnails?.find((t) => t.quality === "high" || (t.width || 0) >= 320)?.url || item.videoThumbnails?.[0]?.url;
              return {
                id: `invidious-${videoId}`,
                title: item.title,
                artistName: (item.author || "Unknown Artist").replace(/\s*-\s*Topic$/i, ""),
                albumId: `invidious-${videoId}`,
                albumTitle: "Invidious Audio",
                trackNumber: 1,
                discNumber: 1,
                durationMs: typeof item.lengthSeconds === "number" && item.lengthSeconds > 0 ? item.lengthSeconds * 1e3 : 0,
                previewUrl: streamUrl,
                downloadUrl: `${streamUrl}&download=1`,
                artworkUrl: thumb,
                isPreview: false,
                invidiousVideoId: videoId,
                sourceType: "invidious",
                fileExtension: "m4a"
              };
            }).filter((x) => x !== null).slice(0, 24);
            res.json({
              tracks,
              sourceLabel: "Invidious Audio",
              instance: baseUrl
            });
            return;
          } catch (err) {
            const msg = err instanceof Error ? err.message : "unreachable";
            errors.push(`${new URL(baseUrl).hostname}: ${msg}`);
          }
        }
        res.status(502).json({
          error: `Invidious song search failed (${errors.slice(0, 3).join("; ")}${errors.length > 3 ? "; ..." : ""}). Try switching instances in Settings.`
        });
        return;
      } catch (err) {
        res.status(400).json({
          error: err instanceof Error ? err.message : "Invalid Invidious configuration."
        });
        return;
      }
    }
    try {
      const data = await fetchJsonWithTimeout(
        `https://itunes.apple.com/search?term=${encodeURIComponent(q)}&entity=song&limit=24`
      );
      const tracks = (data.results || []).filter((s) => s.wrapperType === "track" && s.trackId && s.trackName).map((s) => {
        const preview = s.previewUrl ? s.previewUrl.replace("http://", "https://") : void 0;
        const ext = preview?.toLowerCase().includes(".mp3") ? "mp3" : "m4a";
        return {
          id: String(s.trackId),
          title: s.trackName,
          artistName: s.artistName || "Unknown Artist",
          albumId: String(s.collectionId || s.trackId),
          albumTitle: s.collectionName || "Single",
          trackNumber: s.trackNumber || 1,
          discNumber: s.discNumber || 1,
          durationMs: s.trackTimeMillis || 0,
          previewUrl: preview,
          downloadUrl: preview,
          artworkUrl: upgradeArtworkUrl(s.artworkUrl100 || s.artworkUrl60),
          explicit: s.trackExplicitness === "explicit",
          isPreview: true,
          fileExtension: ext
        };
      });
      res.json({ tracks, sourceLabel: "Open Music Catalog" });
    } catch (err) {
      res.status(502).json({
        error: err instanceof Error ? `Song search failed: ${err.message}` : "Song search failed."
      });
    }
  });
  app.get("/api/search-covers", async (req, res) => {
    const q = typeof req.query.q === "string" ? req.query.q.trim() : "";
    if (!q || q.length > 120) {
      res.status(400).json({ error: "Provide a cover search query between 1 and 120 characters." });
      return;
    }
    try {
      const data = await fetchJsonWithTimeout(
        `https://itunes.apple.com/search?term=${encodeURIComponent(q)}&entity=album&limit=24`
      );
      const seenUrls = /* @__PURE__ */ new Set();
      const covers = (data.results || []).filter((al) => al.artworkUrl100 && al.collectionName).map((al) => {
        const highRes = upgradeArtworkUrl(al.artworkUrl100);
        return {
          id: String(al.collectionId || highRes),
          title: al.collectionName,
          subtitle: `${al.artistName || "Unknown"}${al.releaseDate ? ` \xB7 ${extractYear(al.releaseDate)}` : ""}`,
          url: highRes,
          thumbnailUrl: (al.artworkUrl100 || highRes).replace("http://", "https://")
        };
      }).filter((item) => {
        if (seenUrls.has(item.url)) return false;
        seenUrls.add(item.url);
        return true;
      });
      res.json({ covers });
    } catch (err) {
      res.status(502).json({
        error: err instanceof Error ? `Cover search failed: ${err.message}` : "Cover search failed."
      });
    }
  });
  app.get("/api/cover-proxy", async (req, res) => {
    const rawUrl = typeof req.query.url === "string" ? req.query.url.trim() : "";
    if (!rawUrl) {
      res.status(400).json({ error: "Missing image url parameter." });
      return;
    }
    let currentUrl;
    try {
      currentUrl = new URL(rawUrl);
    } catch {
      res.status(400).json({ error: "Invalid image URL." });
      return;
    }
    const MAX_COVER_BYTES = 10 * 1024 * 1024;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 1e4);
    try {
      let upstream = null;
      for (let hop = 0; hop < 3; hop += 1) {
        if (currentUrl.protocol !== "https:" && currentUrl.protocol !== "http:") {
          res.status(400).json({ error: "Only http:// and https:// image URLs are allowed." });
          return;
        }
        if (isPrivateOrBlockedHost(currentUrl.hostname)) {
          res.status(403).json({ error: "Image host is not permitted." });
          return;
        }
        const attempt = await fetch(currentUrl.toString(), {
          signal: controller.signal,
          redirect: "manual",
          headers: { "User-Agent": "GrooveVault/1.0", Accept: "image/*" }
        });
        if (attempt.status >= 300 && attempt.status < 400) {
          const location = attempt.headers.get("location");
          if (!location) break;
          currentUrl = new URL(location, currentUrl);
          continue;
        }
        upstream = attempt;
        break;
      }
      if (!upstream) {
        res.status(502).json({ error: "Too many redirects while fetching cover image." });
        return;
      }
      if (!upstream.ok) {
        res.status(upstream.status).json({ error: `Image host returned HTTP ${upstream.status}.` });
        return;
      }
      const contentType = (upstream.headers.get("content-type") || "").toLowerCase();
      if (!contentType.startsWith("image/")) {
        res.status(415).json({ error: "The URL did not return a valid image file." });
        return;
      }
      const contentLength = Number(upstream.headers.get("content-length") || 0);
      if (contentLength > MAX_COVER_BYTES) {
        res.status(413).json({ error: "Cover image exceeds 10 MB limit." });
        return;
      }
      const arrayBuffer = await upstream.arrayBuffer();
      if (arrayBuffer.byteLength > MAX_COVER_BYTES) {
        res.status(413).json({ error: "Cover image exceeds 10 MB limit." });
        return;
      }
      res.setHeader("Content-Type", contentType);
      res.setHeader("Content-Length", String(arrayBuffer.byteLength));
      res.setHeader("Cache-Control", "public, max-age=3600");
      res.send(Buffer.from(arrayBuffer));
    } catch (err) {
      res.status(502).json({
        error: err instanceof Error ? `Could not load cover image: ${err.message}` : "Cover fetch failed."
      });
    } finally {
      clearTimeout(timer);
    }
  });
  app.get("/api/media-proxy", async (req, res) => {
    const rawUrl = typeof req.query.url === "string" ? req.query.url.trim() : "";
    const customBaseRaw = typeof req.query.customBase === "string" ? req.query.customBase.trim() : "";
    if (!rawUrl) {
      res.status(400).json({ error: "Missing media url parameter." });
      return;
    }
    let parsed;
    try {
      parsed = new URL(rawUrl);
    } catch {
      res.status(400).json({ error: "Invalid media URL." });
      return;
    }
    if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
      res.status(400).json({ error: "Unsupported media URL protocol." });
      return;
    }
    let extraAllowedHost;
    if (customBaseRaw) {
      const customCheck = validateCustomApiUrl(customBaseRaw);
      if (customCheck.valid && customCheck.normalized) {
        extraAllowedHost = new URL(customCheck.normalized).hostname;
      }
    }
    if (!isHostAllowedForProxy(parsed.hostname, extraAllowedHost)) {
      res.status(403).json({ error: "Media host is not permitted." });
      return;
    }
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 15e3);
    try {
      const upstream = await fetch(parsed.toString(), {
        signal: controller.signal,
        headers: { "User-Agent": "GrooveVault/1.0" }
      });
      if (!upstream.ok) {
        res.status(upstream.status).json({ error: `Media fetch failed (${upstream.status}).` });
        return;
      }
      const contentLength = Number(upstream.headers.get("content-length") || 0);
      if (contentLength > MAX_PROXY_BYTES) {
        res.status(413).json({ error: "Media file exceeds size limit." });
        return;
      }
      const contentType = upstream.headers.get("content-type") || "application/octet-stream";
      const safeTypes = ["audio/", "image/", "application/octet-stream", "video/mp4"];
      if (!safeTypes.some((prefix) => contentType.toLowerCase().startsWith(prefix))) {
        res.status(415).json({ error: "Unsupported media content type." });
        return;
      }
      const arrayBuffer = await upstream.arrayBuffer();
      if (arrayBuffer.byteLength > MAX_PROXY_BYTES) {
        res.status(413).json({ error: "Media file exceeds size limit." });
        return;
      }
      res.setHeader("Content-Type", contentType);
      res.setHeader("Content-Length", String(arrayBuffer.byteLength));
      res.setHeader("Cache-Control", "public, max-age=86400");
      res.send(Buffer.from(arrayBuffer));
    } catch (err) {
      res.status(502).json({
        error: err instanceof Error ? `Proxy error: ${err.message}` : "Proxy error."
      });
    } finally {
      clearTimeout(timer);
    }
  });
  app.all("/api/*", (_req, res) => {
    res.status(404).json({ error: "API route not found." });
  });
  const isProd = process.env.NODE_ENV === "production";
  if (isProd) {
    const distDir = path.resolve(__dirname, "dist");
    app.use(express.static(distDir));
    app.get("*", (_req, res) => {
      res.sendFile(path.join(distDir, "index.html"));
    });
  } else {
    const { createServer: createViteServer } = await import("vite");
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: "spa"
    });
    const srcAssets = path.resolve(__dirname, "src/assets");
    if (fs.existsSync(srcAssets)) {
      app.use("/src/assets", express.static(srcAssets));
    }
    app.use(vite.middlewares);
  }
  app.listen(PORT, "0.0.0.0", () => {
    console.log(`GrooveVault server running on http://localhost:${PORT}`);
  });
}
createServer().catch((err) => {
  console.error("Failed to start server:", err);
  process.exit(1);
});
