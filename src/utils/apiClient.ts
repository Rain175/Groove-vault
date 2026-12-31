import type {
  AlbumItem,
  ArtistSummary,
  CoverSearchResult,
  DiscographyData,
  TrackItem,
} from '../types/music';
import { classifyReleaseType, extractYear } from './archive';

export interface SafeJsonResult<T> {
  ok: boolean;
  status: number;
  data?: T;
  rawText?: string;
  isJson: boolean;
  error?: string;
}

export async function safeReadJson<T>(res: Response): Promise<SafeJsonResult<T>> {
  const rawText = await res.text();
  const contentType = (res.headers.get('content-type') || '').toLowerCase();
  const trimmed = rawText.trim();
  const looksJson =
    contentType.includes('json') ||
    trimmed.startsWith('{') ||
    trimmed.startsWith('[');

  if (looksJson && trimmed) {
    try {
      const parsed = JSON.parse(trimmed) as T & { error?: string; message?: string };
      return {
        ok: res.ok,
        status: res.status,
        data: parsed,
        rawText,
        isJson: true,
        error: !res.ok
          ? parsed?.error || parsed?.message || `Request failed (${res.status}).`
          : undefined,
      };
    } catch {
      // Fall through to non-JSON error handling
    }
  }

  const isNotFoundText =
    res.status === 404 ||
    /^the page could not be found/i.test(trimmed) ||
    /^cannot (get|post)/i.test(trimmed);

  const friendlyError = isNotFoundText
    ? 'API endpoint is unavailable (HTTP 404).'
    : `Unexpected server response (${res.status}).`;

  return {
    ok: false,
    status: res.status,
    rawText,
    isJson: false,
    error: friendlyError,
  };
}

const DIRECT_CORS_MEDIA_HOSTS = [
  'mzstatic.com',
  'itunes.apple.com',
  'coverartarchive.org',
  'archive.org',
];

export function isDirectCorsMediaHost(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return false;
    const host = parsed.hostname.toLowerCase();
    return DIRECT_CORS_MEDIA_HOSTS.some(
      (allowed) => host === allowed || host.endsWith(`.${allowed}`),
    );
  } catch {
    return false;
  }
}

export async function testPipedInstanceDirect(
  baseUrl: string,
): Promise<{ ok: boolean; message: string }> {
  const startedAt = Date.now();
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), 7000);
  try {
    const res = await fetch(
      `${baseUrl}/search?q=${encodeURIComponent('daft punk')}&filter=music_songs`,
      { signal: controller.signal, headers: { Accept: 'application/json' } },
    );
    const latency = Date.now() - startedAt;
    if (!res.ok) {
      return {
        ok: false,
        message: `Instance responded with HTTP ${res.status} (${latency} ms). Try another Piped instance.`,
      };
    }
    const parsed = await safeReadJson<{ items?: unknown[] }>(res);
    if (!parsed.isJson || !Array.isArray(parsed.data?.items)) {
      return {
        ok: false,
        message: 'Endpoint responded, but did not return Piped search JSON.',
      };
    }
    return {
      ok: true,
      message: `Connected directly (${latency} ms · ${parsed.data.items.length} results). Note: full-song server proxy is unavailable on this deployment.`,
    };
  } catch (err) {
    const msg =
      err instanceof DOMException && err.name === 'AbortError'
        ? 'Timed out after 7 seconds.'
        : err instanceof Error
          ? err.message
          : 'Unreachable from browser (network or CORS blocked).';
    return { ok: false, message: `Could not reach Piped instance: ${msg}` };
  } finally {
    window.clearTimeout(timer);
  }
}

interface ItunesResult {
  wrapperType?: string;
  artistId?: number;
  artistName?: string;
  artistLinkUrl?: string;
  primaryGenreName?: string;
  collectionId?: number;
  collectionName?: string;
  collectionViewUrl?: string;
  artworkUrl100?: string;
  artworkUrl60?: string;
  releaseDate?: string;
  trackCount?: number;
  discCount?: number;
  copyright?: string;
  trackId?: number;
  trackName?: string;
  trackNumber?: number;
  discNumber?: number;
  trackTimeMillis?: number;
  previewUrl?: string;
  trackExplicitness?: string;
}

function upgradeArtworkUrl(url?: string): string {
  if (!url) return '';
  return url.replace('http://', 'https://').replace(/\/\d+x\d+bb\./i, '/600x600bb.');
}

/**
 * Direct CORS fallback to Apple's Open Music Catalog when /api/* is unavailable
 * (e.g., if the app is served as a static bundle without the Node/Express server).
 */
export async function searchOpenCatalogDirect(query: string): Promise<ArtistSummary[]> {
  const encoded = encodeURIComponent(query);
  const [artistRes, albumRes] = await Promise.all([
    fetch(`https://itunes.apple.com/search?term=${encoded}&entity=musicArtist&limit=12`),
    fetch(`https://itunes.apple.com/search?term=${encoded}&entity=album&limit=40`),
  ]);

  if (!artistRes.ok) {
    throw new Error(`Catalog search failed (${artistRes.status}).`);
  }

  const artistData = (await artistRes.json()) as { results?: ItunesResult[] };
  const albumData = albumRes.ok
    ? ((await albumRes.json()) as { results?: ItunesResult[] })
    : { results: [] };

  const artworkByArtist = new Map<number, { art: string; count: number }>();
  for (const item of albumData.results || []) {
    if (!item.artistId) continue;
    const prev = artworkByArtist.get(item.artistId);
    const art = upgradeArtworkUrl(item.artworkUrl100 || item.artworkUrl60);
    if (!prev) {
      artworkByArtist.set(item.artistId, { art, count: 1 });
    } else {
      artworkByArtist.set(item.artistId, { art: prev.art || art, count: prev.count + 1 });
    }
  }

  return (artistData.results || [])
    .filter((r) => r.artistId && r.artistName)
    .map((r) => {
      const id = r.artistId!;
      const info = artworkByArtist.get(id);
      return {
        id: String(id),
        name: r.artistName!,
        genre: r.primaryGenreName || 'Music',
        source: 'open-catalog' as const,
        artworkUrl: info?.art || undefined,
        albumCount: info?.count,
        externalUrl: r.artistLinkUrl,
      };
    });
}

export async function fetchOpenCatalogDiscographyDirect(
  artistId: string,
): Promise<DiscographyData> {
  if (!/^\d+$/.test(artistId)) {
    throw new Error('Invalid artist identifier.');
  }

  const [albumsRes, songsRes] = await Promise.all([
    fetch(`https://itunes.apple.com/lookup?id=${artistId}&entity=album&limit=100`),
    fetch(`https://itunes.apple.com/lookup?id=${artistId}&entity=song&limit=200`),
  ]);

  if (!albumsRes.ok) {
    throw new Error(`Could not load discography (${albumsRes.status}).`);
  }

  const albumsData = (await albumsRes.json()) as { results?: ItunesResult[] };
  const songsData = songsRes.ok
    ? ((await songsRes.json()) as { results?: ItunesResult[] })
    : { results: [] };

  const albumItems = albumsData.results || [];
  const songItems = songsData.results || [];
  const artistRow =
    albumItems.find((r) => r.wrapperType === 'artist') ||
    songItems.find((r) => r.wrapperType === 'artist');

  if (!artistRow || !artistRow.artistName) {
    throw new Error('Artist not found in catalog.');
  }

  const artist: ArtistSummary = {
    id: String(artistRow.artistId || artistId),
    name: artistRow.artistName,
    genre: artistRow.primaryGenreName || 'Music',
    source: 'open-catalog',
    externalUrl: artistRow.artistLinkUrl,
  };

  const albumsMap = new Map<string, AlbumItem>();
  for (const col of albumItems) {
    if (col.wrapperType !== 'collection' || !col.collectionId || !col.collectionName) continue;
    const id = String(col.collectionId);
    const trackCount = col.trackCount || 0;
    albumsMap.set(id, {
      id,
      title: col.collectionName,
      artistId: artist.id,
      artistName: col.artistName || artist.name,
      releaseDate: col.releaseDate || '',
      year: extractYear(col.releaseDate),
      genre: col.primaryGenreName || artist.genre,
      releaseType: classifyReleaseType(trackCount, col.collectionName),
      artworkUrl: upgradeArtworkUrl(col.artworkUrl100 || col.artworkUrl60),
      trackCount,
      discCount: 1,
      copyright: col.copyright,
      externalUrl: col.collectionViewUrl,
      tracks: [],
    });
  }

  const seenTrackIds = new Set<string>();
  for (const song of songItems) {
    if (song.wrapperType !== 'track' || !song.trackId || !song.collectionId || !song.trackName) {
      continue;
    }
    const tid = String(song.trackId);
    if (seenTrackIds.has(tid)) continue;
    seenTrackIds.add(tid);

    const cid = String(song.collectionId);
    if (!albumsMap.has(cid)) {
      const colName = song.collectionName || 'Untitled Release';
      albumsMap.set(cid, {
        id: cid,
        title: colName,
        artistId: artist.id,
        artistName: song.artistName || artist.name,
        releaseDate: song.releaseDate || '',
        year: extractYear(song.releaseDate),
        genre: song.primaryGenreName || artist.genre,
        releaseType: classifyReleaseType(song.trackCount || 1, colName),
        artworkUrl: upgradeArtworkUrl(song.artworkUrl100 || song.artworkUrl60),
        trackCount: song.trackCount || 1,
        discCount: song.discCount || 1,
        externalUrl: song.collectionViewUrl,
        tracks: [],
      });
    }

    const album = albumsMap.get(cid)!;
    const preview = song.previewUrl ? song.previewUrl.replace('http://', 'https://') : undefined;
    const track: TrackItem = {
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
      explicit: song.trackExplicitness === 'explicit',
      isPreview: true,
      fileExtension: preview?.toLowerCase().includes('.mp3') ? 'mp3' : 'm4a',
    };
    album.tracks.push(track);
    album.discCount = Math.max(album.discCount, track.discNumber);
  }

  const targetArtistLower = artist.name.toLowerCase();
  const albums = Array.from(albumsMap.values())
    .map((album) => {
      album.tracks.sort((a, b) =>
        a.discNumber !== b.discNumber ? a.discNumber - b.discNumber : a.trackNumber - b.trackNumber,
      );
      if (album.tracks.length > 0 && album.trackCount < album.tracks.length) {
        album.trackCount = album.tracks.length;
      }
      return album;
    })
    .sort((a, b) => {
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
    fetchedAt: new Date().toISOString(),
    sourceLabel: 'Open Music Catalog',
  };
}

export async function searchTracksDirect(query: string): Promise<Array<TrackItem & { artworkUrl?: string }>> {
  const res = await fetch(
    `https://itunes.apple.com/search?term=${encodeURIComponent(query)}&entity=song&limit=24`,
  );
  if (!res.ok) {
    throw new Error(`Song search failed (${res.status}).`);
  }
  const data = (await res.json()) as { results?: ItunesResult[] };
  return (data.results || [])
    .filter((s) => s.wrapperType === 'track' && s.trackId && s.trackName)
    .map((s) => {
      const preview = s.previewUrl ? s.previewUrl.replace('http://', 'https://') : undefined;
      return {
        id: String(s.trackId),
        title: s.trackName!,
        artistName: s.artistName || 'Unknown Artist',
        albumId: String(s.collectionId || s.trackId),
        albumTitle: s.collectionName || 'Single',
        trackNumber: s.trackNumber || 1,
        discNumber: s.discNumber || 1,
        durationMs: s.trackTimeMillis || 0,
        previewUrl: preview,
        downloadUrl: preview,
        artworkUrl: upgradeArtworkUrl(s.artworkUrl100 || s.artworkUrl60),
        explicit: s.trackExplicitness === 'explicit',
        isPreview: true,
        fileExtension: preview?.toLowerCase().includes('.mp3') ? 'mp3' : 'm4a',
      };
    });
}

export async function searchCoversDirect(query: string): Promise<CoverSearchResult[]> {
  const res = await fetch(
    `https://itunes.apple.com/search?term=${encodeURIComponent(query)}&entity=album&limit=24`,
  );
  if (!res.ok) {
    throw new Error(`Cover search failed (${res.status}).`);
  }
  const data = (await res.json()) as { results?: ItunesResult[] };
  const seenUrls = new Set<string>();
  return (data.results || [])
    .filter((al) => al.artworkUrl100 && al.collectionName)
    .map((al) => {
      const highRes = upgradeArtworkUrl(al.artworkUrl100);
      return {
        id: String(al.collectionId || highRes),
        title: al.collectionName!,
        subtitle: `${al.artistName || 'Unknown'}${al.releaseDate ? ` · ${extractYear(al.releaseDate)}` : ''}`,
        url: highRes,
        thumbnailUrl: (al.artworkUrl100 || highRes).replace('http://', 'https://'),
      };
    })
    .filter((item) => {
      if (seenUrls.has(item.url)) return false;
      seenUrls.add(item.url);
      return true;
    });
}
