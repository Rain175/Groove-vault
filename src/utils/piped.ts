import type { PipedInstanceInfo } from '../types/music.ts';
import { isPrivateOrBlockedHost, validateCustomApiUrl } from './archive.ts';

export const DEFAULT_PIPED_INSTANCE_URL = 'https://pipedapi.kavin.rocks';

export const DEFAULT_PIPED_INSTANCES: PipedInstanceInfo[] = [
  { name: 'kavin.rocks (Official)', apiUrl: 'https://pipedapi.kavin.rocks', cdn: true },
  { name: 'leptons.xyz', apiUrl: 'https://pipedapi.leptons.xyz', cdn: true },
  { name: 'adminforge.de', apiUrl: 'https://pipedapi.adminforge.de', cdn: false },
  { name: 'piped.yt', apiUrl: 'https://api.piped.yt', cdn: false },
  { name: 'private.coffee', apiUrl: 'https://api.piped.private.coffee', cdn: false },
  { name: 'reallyaweso.me', apiUrl: 'https://pipedapi.reallyaweso.me', cdn: false },
  { name: 'ducks.party', apiUrl: 'https://pipedapi.ducks.party', cdn: false },
  { name: 'drgns.space', apiUrl: 'https://pipedapi.drgns.space', cdn: false },
  { name: 'nosebs.ru', apiUrl: 'https://pipedapi.nosebs.ru', cdn: false },
  { name: 'privacy.com.de', apiUrl: 'https://piped-api.privacy.com.de', cdn: false },
  { name: 'kavin.rocks libre', apiUrl: 'https://pipedapi-libre.kavin.rocks', cdn: false },
];

export interface PipedSearchItem {
  type?: string;
  url?: string;
  title?: string;
  uploaderName?: string;
  author?: string;
  thumbnail?: string;
  duration?: number;
  isShort?: boolean;
  videoId?: string;
}

export interface PipedAudioStream {
  url?: string;
  format?: string;
  quality?: string;
  mimeType?: string;
  codec?: string;
  bitrate?: number;
  videoOnly?: boolean;
  contentLength?: number;
}

export interface SelectedPipedAudio {
  url: string;
  mimeType: string;
  fileExtension: string;
  bitrate: number;
  quality: string;
}

const UNWANTED_VARIANT_WORDS = [
  'remix',
  'live',
  'karaoke',
  'instrumental',
  'cover',
  'slowed',
  'reverb',
  'nightcore',
  'sped up',
  '8d',
  'acoustic',
  'parody',
  'reaction',
  'tutorial',
  'teaser',
  'snippet',
  'trailer',
  'mashup',
  'tribute',
];

export function normalizePipedText(input: string): string {
  return (input || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\((feat|ft|with)\.?[^)]*\)/gi, ' ')
    .replace(/\[(feat|ft|with)\.?[^\]]*\]/gi, ' ')
    .replace(/\b(official\s+(audio|video|music\s+video|lyric\s+video)|lyrics?|hq|hd|4k|audio)\b/gi, ' ')
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function extractPipedVideoId(item: Pick<PipedSearchItem, 'videoId' | 'url'>): string | null {
  if (item.videoId && /^[a-zA-Z0-9_-]{6,20}$/.test(item.videoId)) {
    return item.videoId;
  }
  const rawUrl = item.url || '';
  if (!rawUrl) return null;
  const vMatch = rawUrl.match(/[?&]v=([a-zA-Z0-9_-]{6,20})/);
  if (vMatch) return vMatch[1];
  const shortMatch = rawUrl.match(/\/(?:watch|shorts|embed)\/([a-zA-Z0-9_-]{6,20})/);
  if (shortMatch) return shortMatch[1];
  return null;
}

export function parsePipedInstancesMarkdown(markdown: string): PipedInstanceInfo[] {
  const seen = new Set<string>();
  const results: PipedInstanceInfo[] = [];

  for (const line of (markdown || '').split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed.includes('|') || trimmed.startsWith('---') || trimmed.startsWith('Instance Name')) {
      continue;
    }
    const cols = trimmed.split('|').map((c) => c.trim());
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
      locations: cols[2] || undefined,
      cdn: cols[3] ? /^yes$/i.test(cols[3]) : undefined,
    });
  }

  return results;
}

export function scorePipedSearchCandidate(
  item: PipedSearchItem,
  target: { artist: string; title: string; durationMs?: number },
): number {
  const type = (item.type || 'stream').toLowerCase();
  if (type !== 'stream') return -1000;
  if (item.isShort) return -500;
  if (!extractPipedVideoId(item)) return -1000;

  const rawTitle = (item.title || '').toLowerCase();
  const rawUploader = (item.uploaderName || item.author || '').toLowerCase();
  const normTitle = normalizePipedText(item.title || '');
  const normUploader = normalizePipedText(item.uploaderName || item.author || '');
  const targetTitle = normalizePipedText(target.title);
  const targetArtist = normalizePipedText(target.artist);

  let score = 0;

  // Title similarity
  if (targetTitle) {
    if (normTitle === targetTitle) {
      score += 55;
    } else if (normTitle.includes(targetTitle)) {
      score += 36;
    } else {
      const targetWords = targetTitle.split(' ').filter((w) => w.length > 1);
      if (targetWords.length > 0) {
        const matched = targetWords.filter((w) => normTitle.includes(w)).length;
        score += Math.round((matched / targetWords.length) * 32);
      }
    }
  }

  // Artist / uploader match
  if (targetArtist) {
    const isTopic = rawUploader.includes(' - topic');
    if (normUploader.includes(targetArtist)) {
      score += isTopic ? 42 : 26;
    } else if (normTitle.includes(targetArtist)) {
      score += 18;
    } else {
      const artistWords = targetArtist.split(' ').filter((w) => w.length > 1);
      if (artistWords.length > 0) {
        const matched = artistWords.filter(
          (w) => normUploader.includes(w) || normTitle.includes(w),
        ).length;
        score += Math.round((matched / artistWords.length) * 16);
      }
    }
  }

  // Official topic / music audio preference
  if (rawUploader.endsWith(' - topic')) score += 12;
  if (/\bofficial audio\b/.test(rawTitle)) score += 6;

  // Duration closeness check (strongly avoids 30s previews, 1h loops, and extended live versions)
  const durationSec = typeof item.duration === 'number' && item.duration > 0 ? item.duration : 0;
  if (target.durationMs && target.durationMs > 0 && durationSec > 0) {
    const targetSec = target.durationMs / 1000;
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

  // Penalize unwanted variants unless the requested title actually asks for them
  const rawTargetTitle = (target.title || '').toLowerCase();
  for (const word of UNWANTED_VARIANT_WORDS) {
    if (rawTitle.includes(word) && !rawTargetTitle.includes(word)) {
      score -= 24;
    }
  }

  return score;
}

export function extensionFromMimeOrFormat(mimeType?: string, format?: string): string {
  const mime = (mimeType || '').toLowerCase();
  const fmt = (format || '').toLowerCase();
  if (mime.includes('mp4') || mime.includes('m4a') || mime.includes('aac') || fmt === 'm4a') {
    return 'm4a';
  }
  if (mime.includes('mpeg') || mime.includes('mp3') || fmt === 'mp3') {
    return 'mp3';
  }
  if (mime.includes('webm') || fmt === 'webm' || fmt === 'opus') {
    return 'webm';
  }
  if (mime.includes('ogg') || fmt === 'ogg') {
    return 'ogg';
  }
  return 'm4a';
}

export function isValidStreamUrl(rawUrl?: string): boolean {
  if (!rawUrl || typeof rawUrl !== 'string') return false;
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return false;
    return !isPrivateOrBlockedHost(parsed.hostname);
  } catch {
    return false;
  }
}

export function pickBestPipedAudioStream(
  streams: PipedAudioStream[],
  maxBytes = 55 * 1024 * 1024,
): SelectedPipedAudio | null {
  const eligible = (streams || []).filter((s) => {
    if (!s || s.videoOnly) return false;
    if (!isValidStreamUrl(s.url)) return false;
    if (typeof s.contentLength === 'number' && s.contentLength > maxBytes) return false;
    return true;
  });

  if (eligible.length === 0) return null;

  const isM4a = (s: PipedAudioStream) =>
    extensionFromMimeOrFormat(s.mimeType, s.format) === 'm4a';

  const isMp3 = (s: PipedAudioStream) =>
    extensionFromMimeOrFormat(s.mimeType, s.format) === 'mp3';

  const scoreStream = (s: PipedAudioStream) => {
    const bitrate = Number(s.bitrate) || 0;
    // Prefer M4A/AAC strongly so iTunes MP4 metadata tagging & cross-browser playback work seamlessly
    const formatScore = isM4a(s) ? 1000 : isMp3(s) ? 800 : 400;
    // Prefer high quality around 128-256 kbps without preferring absurdly huge files
    const bitrateScore = bitrate > 0 ? Math.min(bitrate, 320000) / 1000 : 64;
    return formatScore + bitrateScore;
  };

  eligible.sort((a, b) => scoreStream(b) - scoreStream(a));
  const best = eligible[0];
  const fileExtension = extensionFromMimeOrFormat(best.mimeType, best.format);
  const defaultMime =
    fileExtension === 'm4a'
      ? 'audio/mp4'
      : fileExtension === 'mp3'
        ? 'audio/mpeg'
        : fileExtension === 'webm'
          ? 'audio/webm'
          : 'audio/ogg';
  const rawMime = (best.mimeType || '').split(';')[0].trim().toLowerCase();
  const mimeType = rawMime.startsWith('audio/') ? rawMime : defaultMime;
  const bitrate = Number(best.bitrate) || 0;
  const quality =
    best.quality || (bitrate > 0 ? `${Math.round(bitrate / 1000)} kbps` : fileExtension.toUpperCase());

  return {
    url: best.url!,
    mimeType,
    fileExtension,
    bitrate,
    quality,
  };
}

export function buildPipedStreamPath(params: {
  artist: string;
  title: string;
  durationMs?: number;
  videoId?: string;
  instanceUrl?: string;
  autoFailover?: boolean;
  download?: boolean;
}): string {
  const qs = new URLSearchParams();
  if (params.videoId) {
    qs.set('videoId', params.videoId);
  }
  if (params.artist) {
    qs.set('artist', params.artist);
  }
  if (params.title) {
    qs.set('title', params.title);
  }
  if (params.durationMs && params.durationMs > 0) {
    qs.set('durationMs', String(Math.round(params.durationMs)));
  }
  if (params.instanceUrl?.trim()) {
    qs.set('instance', params.instanceUrl.trim());
  }
  if (params.autoFailover !== undefined) {
    qs.set('failover', params.autoFailover ? '1' : '0');
  }
  if (params.download) {
    qs.set('download', '1');
  }
  return `/api/piped/stream?${qs.toString()}`;
}

export function isPipedInstanceUnavailableError(message: string): boolean {
  const lower = (message || '').toLowerCase();
  return (
    lower.includes('could not find a working piped match') ||
    lower.includes('could not reach a working piped instance') ||
    lower.includes('could not return an audio stream') ||
    lower.includes('api endpoint is unavailable') ||
    lower.includes('api route not found') ||
    lower.includes('http 404') ||
    lower.includes('http 502') ||
    lower.includes('http 503') ||
    lower.includes('http 504') ||
    lower.includes('http 525') ||
    lower.includes('http 410') ||
    lower.includes('http 429') ||
    lower.includes('fetch failed') ||
    lower.includes('unreachable') ||
    lower.includes('econnrefused') ||
    lower.includes('enotfound') ||
    lower.includes('timed out') ||
    lower.includes('timeout')
  );
}

