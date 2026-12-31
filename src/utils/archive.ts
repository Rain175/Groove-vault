import type {
  AlbumItem,
  ArchiveTreeNode,
  FolderTemplate,
  ReleaseType,
  TrackItem,
} from '../types/music';

const WINDOWS_RESERVED = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\..*)?$/i;

export function sanitizePathSegment(raw: string, fallback = 'Untitled'): string {
  if (!raw || typeof raw !== 'string') return fallback;
  let cleaned = raw
    .replace(/[\u0000-\u001F\u007F]/g, '')
    .replace(/[<>:"/\\|?*]+/g, ' ')
    .replace(/\.{2,}/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/[. ]+$/g, '');

  if (!cleaned) return fallback;
  if (WINDOWS_RESERVED.test(cleaned)) {
    cleaned = `_${cleaned}`;
  }
  if (cleaned.length > 96) {
    cleaned = cleaned.slice(0, 96).trim().replace(/[. ]+$/g, '');
  }
  return cleaned || fallback;
}

export function extractYear(releaseDate?: string): string {
  if (!releaseDate) return 'Unknown';
  const match = releaseDate.match(/(\d{4})/);
  return match ? match[1] : 'Unknown';
}

export function classifyReleaseType(
  trackCount: number,
  collectionName: string,
): ReleaseType {
  const lower = (collectionName || '').toLowerCase();
  if (
    /\b(greatest hits|best of|anthology|compilation|collection|essentials|complete)\b/.test(
      lower,
    )
  ) {
    return 'compilation';
  }
  if (/\bep\b/.test(lower) || /\b-\s*ep$/i.test(collectionName || '')) {
    return 'ep';
  }
  if (/\bsingle\b/.test(lower) || /\b-\s*single$/i.test(collectionName || '')) {
    return 'single';
  }
  if (trackCount <= 3) return 'single';
  if (trackCount <= 6) return 'ep';
  return 'album';
}

export function formatAlbumFolderName(
  album: Pick<AlbumItem, 'title' | 'year'>,
  index: number,
  template: FolderTemplate,
): string {
  const safeTitle = sanitizePathSegment(album.title, 'Untitled Album');
  const safeYear = sanitizePathSegment(album.year || 'Unknown', 'Unknown');
  const padded = String(index + 1).padStart(2, '0');

  switch (template) {
    case 'index-album-year':
      return `${padded} - ${safeTitle} (${safeYear})`;
    case 'album-only':
      return safeTitle;
    case 'year-album':
    default:
      return `${safeYear} - ${safeTitle}`;
  }
}

export function formatTrackFileName(
  track: Pick<TrackItem, 'title' | 'trackNumber' | 'discNumber' | 'fileExtension'>,
  multiDisc = false,
): string {
  const num = String(Math.max(1, track.trackNumber || 1)).padStart(2, '0');
  const prefix = multiDisc ? `${Math.max(1, track.discNumber || 1)}-${num}` : num;
  const safeTitle = sanitizePathSegment(track.title, `Track ${num}`);
  const ext = (track.fileExtension || 'm4a').replace(/[^a-zA-Z0-9]/g, '').toLowerCase() || 'm4a';
  return `${prefix} - ${safeTitle}.${ext}`;
}

export function buildZipFileName(artistName: string, albumCount: number, singleAlbumTitle?: string): string {
  const safeArtist = sanitizePathSegment(artistName, 'Artist');
  if (albumCount === 1 && singleAlbumTitle) {
    return `${safeArtist} - ${sanitizePathSegment(singleAlbumTitle, 'Album')}.zip`;
  }
  return `${safeArtist} - Discography (${albumCount} ${albumCount === 1 ? 'Release' : 'Releases'}).zip`;
}

export function buildM3uPlaylist(
  album: Pick<AlbumItem, 'title' | 'artistName' | 'tracks' | 'discCount'>,
): string {
  const multiDisc = (album.discCount || 1) > 1;
  const lines: string[] = ['#EXTM3U', `#PLAYLIST:${album.artistName} - ${album.title}`];
  for (const track of album.tracks) {
    const secs = Math.max(0, Math.round((track.durationMs || 0) / 1000));
    lines.push(`#EXTINF:${secs},${track.artistName || album.artistName} - ${track.title}`);
    lines.push(track.zipPath ? track.zipPath.split('/').pop() || formatTrackFileName(track, multiDisc) : formatTrackFileName(track, multiDisc));
  }
  return lines.join('\n') + '\n';
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB'];
  let val = bytes;
  let unit = 0;
  while (val >= 1024 && unit < units.length - 1) {
    val /= 1024;
    unit += 1;
  }
  return `${unit === 0 ? Math.round(val) : val.toFixed(val >= 100 ? 0 : 1)} ${units[unit]}`;
}

export function formatDuration(ms: number): string {
  if (!Number.isFinite(ms) || ms <= 0) return '0:00';
  const totalSec = Math.floor(ms / 1000);
  const mins = Math.floor(totalSec / 60);
  const secs = totalSec % 60;
  return `${mins}:${String(secs).padStart(2, '0')}`;
}

export function computeRetryDelay(attempt: number, baseMs = 450, maxMs = 4500): number {
  const clampedAttempt = Math.max(0, Math.floor(attempt));
  return Math.min(maxMs, baseMs * Math.pow(2, clampedAttempt));
}

export function isPrivateOrBlockedHost(hostname: string): boolean {
  const h = hostname.trim().toLowerCase().replace(/^\[|\]$/g, '');
  if (!h) return true;
  if (
    h === 'localhost' ||
    h === '0.0.0.0' ||
    h === '::1' ||
    h === '::' ||
    h.endsWith('.local') ||
    h.endsWith('.internal') ||
    h === 'metadata.google.internal'
  ) {
    return true;
  }

  // IPv4 private / loopback / link-local ranges
  const ipv4 = h.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (ipv4) {
    const [a, b] = [Number(ipv4[1]), Number(ipv4[2])];
    if (a === 127 || a === 10 || a === 0) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a >= 224) return true;
  }

  // IPv6 private / link-local
  if (h.startsWith('fc') || h.startsWith('fd') || h.startsWith('fe80:') || h.startsWith('::ffff:127.')) {
    return true;
  }
  return false;
}

export function validateCustomApiUrl(raw: string): { valid: boolean; normalized?: string; error?: string } {
  const trimmed = (raw || '').trim();
  if (!trimmed) {
    return { valid: false, error: 'Enter a base URL such as https://api.example.com' };
  }
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { valid: false, error: 'Must be a valid absolute URL including https://' };
  }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    return { valid: false, error: 'Only http:// and https:// endpoints are supported.' };
  }
  if (isPrivateOrBlockedHost(parsed.hostname)) {
    return { valid: false, error: 'Localhost, private network, and metadata addresses are not allowed.' };
  }
  const normalized = parsed.toString().replace(/\/+$/, '');
  return { valid: true, normalized };
}

export function buildArchiveFolderTree(
  artistName: string,
  albums: AlbumItem[],
  template: FolderTemplate,
  options: { includeArtwork?: boolean; includeMetadataJson?: boolean; includeM3uPlaylist?: boolean } = {},
): ArchiveTreeNode {
  const {
    includeArtwork = true,
    includeMetadataJson = true,
    includeM3uPlaylist = true,
  } = options;
  const rootName = sanitizePathSegment(artistName, 'Artist');
  const albumNodes: ArchiveTreeNode[] = albums.map((album, idx) => {
    const folder = formatAlbumFolderName(album, idx, template);
    const folderPath = `${rootName}/${folder}`;
    const multiDisc = (album.discCount || 1) > 1;
    const files: ArchiveTreeNode[] = [];

    if (includeArtwork) {
      files.push({ name: 'cover.jpg', path: `${folderPath}/cover.jpg`, type: 'file', kind: 'artwork' });
    }
    if (includeMetadataJson) {
      files.push({ name: 'album.json', path: `${folderPath}/album.json`, type: 'file', kind: 'metadata' });
    }
    if (includeM3uPlaylist) {
      files.push({ name: 'tracklist.m3u', path: `${folderPath}/tracklist.m3u`, type: 'file', kind: 'playlist' });
    }
    for (const track of album.tracks) {
      const fileName = formatTrackFileName(track, multiDisc);
      files.push({
        name: fileName,
        path: `${folderPath}/${fileName}`,
        type: 'file',
        kind: 'audio',
        sizeHint: track.durationMs ? formatDuration(track.durationMs) : undefined,
      });
    }

    return {
      name: folder,
      path: folderPath,
      type: 'folder',
      children: files,
    };
  });

  const rootChildren: ArchiveTreeNode[] = [];
  if (includeMetadataJson) {
    rootChildren.push({
      name: 'discography.json',
      path: `${rootName}/discography.json`,
      type: 'file',
      kind: 'metadata',
    });
  }
  rootChildren.push(...albumNodes);

  return {
    name: rootName,
    path: rootName,
    type: 'folder',
    children: rootChildren,
  };
}

export function hasMultipleArtists(tracks: Array<{ artistName?: string }>): boolean {
  const seen = new Set<string>();
  for (const t of tracks) {
    const name = (t.artistName || '').trim().toLowerCase();
    if (name) seen.add(name);
    if (seen.size > 1) return true;
  }
  return false;
}

export function reorderList<T>(items: T[], fromIndex: number, toIndex: number): T[] {
  if (
    fromIndex === toIndex ||
    fromIndex < 0 ||
    toIndex < 0 ||
    fromIndex >= items.length ||
    toIndex >= items.length
  ) {
    return items;
  }
  const next = [...items];
  const [moved] = next.splice(fromIndex, 1);
  next.splice(toIndex, 0, moved);
  return next;
}

export function isSafeImageUrl(raw: string): { valid: boolean; normalized?: string; error?: string } {
  const trimmed = (raw || '').trim();
  if (!trimmed) {
    return { valid: false, error: 'Enter an image URL starting with https://' };
  }
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { valid: false, error: 'Must be a valid absolute image URL.' };
  }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    return { valid: false, error: 'Only http:// and https:// image URLs are allowed.' };
  }
  if (isPrivateOrBlockedHost(parsed.hostname)) {
    return { valid: false, error: 'Localhost, private network, and metadata addresses are not allowed.' };
  }
  return { valid: true, normalized: parsed.toString() };
}

export function buildMixedAlbum(params: {
  id: string;
  title: string;
  albumArtist: string;
  year: string;
  genre: string;
  coverUrl: string;
  isCompilation: boolean;
  tracks: Array<Omit<TrackItem, 'trackNumber' | 'discNumber' | 'albumId' | 'albumTitle'> & { originArchiveId?: string; originZipPath?: string }>;
}): AlbumItem {
  const albumTitle = params.title.trim() || 'Untitled Mix';
  const artistName = params.albumArtist.trim() || (params.isCompilation ? 'Various Artists' : params.tracks[0]?.artistName || 'Various Artists');
  const year = /^\d{4}$/.test(params.year.trim()) ? params.year.trim() : String(new Date().getFullYear());
  const genre = params.genre.trim() || 'Mix';

  const tracks = params.tracks.map((track, idx) => ({
    ...track,
    albumId: params.id,
    albumTitle,
    trackNumber: idx + 1,
    discNumber: 1,
  }));

  return {
    id: params.id,
    title: albumTitle,
    artistId: `mix-${params.id}`,
    artistName,
    releaseDate: `${year}-01-01`,
    year,
    genre,
    releaseType: params.isCompilation ? 'compilation' : 'album',
    artworkUrl: params.coverUrl,
    trackCount: tracks.length,
    discCount: 1,
    tracks,
  };
}

export function parseUploadedTrackName(fileName: string): {
  title: string;
  artistName: string;
  fileExtension: string;
} {
  const trimmed = (fileName || '').trim();
  const dotIdx = trimmed.lastIndexOf('.');
  const extRaw = dotIdx > 0 ? trimmed.slice(dotIdx + 1).toLowerCase() : 'm4a';
  const fileExtension = ['m4a', 'mp3', 'mp4'].includes(extRaw) ? (extRaw === 'mp4' ? 'm4a' : extRaw) : 'm4a';
  const base = (dotIdx > 0 ? trimmed.slice(0, dotIdx) : trimmed).replace(/^\d{1,2}\s*[-._]\s*/, '').trim();

  const sepMatch = base.match(/^(.+?)\s+-\s+(.+)$/);
  if (sepMatch && sepMatch[1].trim() && sepMatch[2].trim()) {
    return {
      artistName: sepMatch[1].trim(),
      title: sepMatch[2].trim(),
      fileExtension,
    };
  }

  return {
    artistName: 'Unknown Artist',
    title: base || 'Untitled Track',
    fileExtension,
  };
}

