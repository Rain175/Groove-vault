import type { InvidiousInstanceInfo } from '../types/music.ts';
import { validateCustomApiUrl } from './archive.ts';
import {
  extensionFromMimeOrFormat,
  isValidStreamUrl,
  normalizePipedText,
} from './piped.ts';

export const DEFAULT_INVIDIOUS_INSTANCE_URL = 'https://invidious.tiekoetter.com';

export const DEFAULT_INVIDIOUS_INSTANCES: InvidiousInstanceInfo[] = [
  { name: 'tiekoetter.com', apiUrl: 'https://invidious.tiekoetter.com', api: true },
  { name: 'chocolatemoo53.com', apiUrl: 'https://yt.chocolatemoo53.com', api: true, cors: true },
  { name: 'nadeko.net', apiUrl: 'https://inv.nadeko.net', api: false, cors: false },
  { name: 'nerdvpn.de', apiUrl: 'https://invidious.nerdvpn.de', api: false, cors: false },
];

export interface InvidiousSearchItem {
  type?: string;
  videoId?: string;
  title?: string;
  author?: string;
  lengthSeconds?: number;
  liveNow?: boolean;
  videoThumbnails?: Array<{ url?: string; quality?: string; width?: number }>;
}

export interface InvidiousAdaptiveFormat {
  url?: string;
  type?: string;
  container?: string;
  encoding?: string;
  bitrate?: string | number;
  audioQuality?: string;
  audioSampleRate?: string | number;
  clen?: string | number;
  qualityLabel?: string;
  resolution?: string;
}

export interface SelectedInvidiousAudio {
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

export function extractInvidiousVideoId(item: Pick<InvidiousSearchItem, 'videoId'>): string | null {
  if (item.videoId && /^[a-zA-Z0-9_-]{6,20}$/.test(item.videoId)) {
    return item.videoId;
  }
  return null;
}

export function scoreInvidiousSearchCandidate(
  item: InvidiousSearchItem,
  target: { artist: string; title: string; durationMs?: number },
): number {
  const type = (item.type || 'video').toLowerCase();
  if (type !== 'video') return -1000;
  if (item.liveNow) return -500;
  if (!extractInvidiousVideoId(item)) return -1000;

  const rawTitle = (item.title || '').toLowerCase();
  const rawAuthor = (item.author || '').toLowerCase();
  const normTitle = normalizePipedText(item.title || '');
  const normAuthor = normalizePipedText(item.author || '');
  const targetTitle = normalizePipedText(target.title);
  const targetArtist = normalizePipedText(target.artist);

  let score = 0;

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

  if (targetArtist) {
    const isTopic = rawAuthor.includes(' - topic');
    if (normAuthor.includes(targetArtist)) {
      score += isTopic ? 42 : 26;
    } else if (normTitle.includes(targetArtist)) {
      score += 18;
    } else {
      const artistWords = targetArtist.split(' ').filter((w) => w.length > 1);
      if (artistWords.length > 0) {
        const matched = artistWords.filter(
          (w) => normAuthor.includes(w) || normTitle.includes(w),
        ).length;
        score += Math.round((matched / artistWords.length) * 16);
      }
    }
  }

  if (rawAuthor.endsWith(' - topic')) score += 12;
  if (/\bofficial audio\b/.test(rawTitle)) score += 6;

  const durationSec =
    typeof item.lengthSeconds === 'number' && item.lengthSeconds > 0 ? item.lengthSeconds : 0;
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

  const rawTargetTitle = (target.title || '').toLowerCase();
  for (const word of UNWANTED_VARIANT_WORDS) {
    if (rawTitle.includes(word) && !rawTargetTitle.includes(word)) {
      score -= 24;
    }
  }

  return score;
}

export function pickBestInvidiousAudioStream(
  formats: InvidiousAdaptiveFormat[],
  maxBytes = 55 * 1024 * 1024,
): SelectedInvidiousAudio | null {
  const eligible = (formats || []).filter((f) => {
    if (!f) return false;
    const mime = (f.type || '').toLowerCase();
    const isAudio = mime.startsWith('audio/') || (Boolean(f.audioQuality) && !f.resolution);
    if (!isAudio) return false;
    if (!isValidStreamUrl(f.url)) return false;
    const clen = Number(f.clen || 0);
    if (clen > 0 && clen > maxBytes) return false;
    return true;
  });

  if (eligible.length === 0) return null;

  const getExt = (f: InvidiousAdaptiveFormat) =>
    extensionFromMimeOrFormat(f.type, f.container || f.encoding);

  const scoreFormat = (f: InvidiousAdaptiveFormat) => {
    const ext = getExt(f);
    const bitrate = Number(f.bitrate) || 0;
    const formatScore = ext === 'm4a' ? 1000 : ext === 'mp3' ? 800 : 400;
    const bitrateScore = bitrate > 0 ? Math.min(bitrate, 320000) / 1000 : 64;
    return formatScore + bitrateScore;
  };

  eligible.sort((a, b) => scoreFormat(b) - scoreFormat(a));
  const best = eligible[0];
  const fileExtension = getExt(best);
  const rawMime = (best.type || '').split(';')[0].trim().toLowerCase();
  const defaultMime =
    fileExtension === 'm4a'
      ? 'audio/mp4'
      : fileExtension === 'mp3'
        ? 'audio/mpeg'
        : fileExtension === 'webm'
          ? 'audio/webm'
          : 'audio/ogg';
  const mimeType = rawMime.startsWith('audio/') ? rawMime : defaultMime;
  const bitrate = Number(best.bitrate) || 0;
  const quality =
    bitrate > 0
      ? `${Math.round(bitrate / 1000)} kbps`
      : best.audioQuality
        ? String(best.audioQuality).replace(/^AUDIO_QUALITY_/i, '').toLowerCase()
        : fileExtension.toUpperCase();

  return {
    url: best.url!,
    mimeType,
    fileExtension,
    bitrate,
    quality,
  };
}

export function buildInvidiousStreamPath(params: {
  artist: string;
  title: string;
  durationMs?: number;
  videoId?: string;
  instanceUrl?: string;
  autoFailover?: boolean;
  download?: boolean;
}): string {
  const qs = new URLSearchParams();
  if (params.videoId) qs.set('videoId', params.videoId);
  if (params.artist) qs.set('artist', params.artist);
  if (params.title) qs.set('title', params.title);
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
  return `/api/invidious/stream?${qs.toString()}`;
}

export function parseInvidiousInstancesList(raw: unknown): InvidiousInstanceInfo[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const results: InvidiousInstanceInfo[] = [];
  for (const entry of raw) {
    if (!Array.isArray(entry) || entry.length < 2) continue;
    const host = String(entry[0] || '').trim();
    const meta = entry[1] as { uri?: string; api?: boolean | null; cors?: boolean | null; type?: string } | null;
    if (!meta || meta.type !== 'https' || typeof meta.uri !== 'string') continue;
    const check = validateCustomApiUrl(meta.uri);
    if (!check.valid || !check.normalized || seen.has(check.normalized)) continue;
    seen.add(check.normalized);
    results.push({
      name: host || new URL(check.normalized).hostname,
      apiUrl: check.normalized,
      api: meta.api === true,
      cors: meta.cors === true,
    });
  }
  return results;
}

export function isInvidiousInstanceUnavailableError(message: string): boolean {
  const lower = (message || '').toLowerCase();
  return (
    lower.includes('could not find a working invidious match') ||
    lower.includes('could not reach a working invidious instance') ||
    lower.includes('invidious') && (lower.includes('http 403') || lower.includes('http 500') || lower.includes('http 502') || lower.includes('http 503') || lower.includes('http 504') || lower.includes('fetch failed') || lower.includes('failed to fetch') || lower.includes('timed out')) ||
    lower.includes('api endpoint is unavailable') ||
    lower.includes('api route not found') ||
    lower.includes('http 404') ||
    lower.includes('http 429') ||
    lower.includes('http 502') ||
    lower.includes('http 503') ||
    lower.includes('http 504') ||
    lower.includes('http 525') ||
    lower.includes('fetch failed') ||
    lower.includes('failed to fetch') ||
    lower.includes('unreachable') ||
    lower.includes('timeout') ||
    lower.includes('timed out')
  );
}
