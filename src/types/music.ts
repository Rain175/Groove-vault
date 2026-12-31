export type ReleaseType = 'album' | 'ep' | 'single' | 'compilation';

export type ApiSourceMode = 'piped' | 'invidious' | 'open-catalog';

export type FolderTemplate = 'year-album' | 'index-album-year' | 'album-only';

export type CompressionLevel = 'fast' | 'balanced' | 'maximum';

export interface PipedInstanceInfo {
  name: string;
  apiUrl: string;
  locations?: string;
  cdn?: boolean;
}

export interface InvidiousInstanceInfo {
  name: string;
  apiUrl: string;
  api?: boolean;
  cors?: boolean;
}

export interface ArtistSummary {
  id: string;
  name: string;
  genre: string;
  source: ApiSourceMode;
  artworkUrl?: string;
  albumCount?: number;
  externalUrl?: string;
}

export interface TrackItem {
  id: string;
  title: string;
  artistName: string;
  albumId: string;
  albumTitle: string;
  trackNumber: number;
  discNumber: number;
  durationMs: number;
  previewUrl?: string;
  downloadUrl?: string;
  zipPath?: string;
  sizeBytes?: number;
  explicit?: boolean;
  isPreview?: boolean;
  localBlobId?: string;
  pipedVideoId?: string;
  invidiousVideoId?: string;
  streamQuality?: string;
  sourceType?: 'piped' | 'invidious' | 'preview' | 'custom' | 'local';
  fileExtension: string;
}

export interface AlbumItem {
  id: string;
  title: string;
  artistId: string;
  artistName: string;
  releaseDate: string;
  year: string;
  genre: string;
  releaseType: ReleaseType;
  artworkUrl: string;
  trackCount: number;
  discCount: number;
  copyright?: string;
  externalUrl?: string;
  folderName?: string;
  tracks: TrackItem[];
}

export interface DiscographyData {
  artist: ArtistSummary;
  albums: AlbumItem[];
  fetchedAt: string;
  sourceLabel: string;
  sourceUrl?: string;
}

export interface AppSettings {
  apiSource: ApiSourceMode;
  pipedInstanceUrl: string;
  pipedAutoFailover: boolean;
  pipedFallbackToPreview: boolean;
  invidiousInstanceUrl: string;
  invidiousAutoFailover: boolean;
  invidiousFallbackToPreview: boolean;
  customApiBaseUrl: string;
  folderTemplate: FolderTemplate;
  compressionLevel: CompressionLevel;
  concurrency: number;
  maxRetries: number;
  includeArtwork: boolean;
  includeMetadataJson: boolean;
  includeM3uPlaylist: boolean;
  embedAudioTags: boolean;
  autoDownloadToDisk: boolean;
}

export const DEFAULT_SETTINGS: AppSettings = {
  apiSource: 'piped',
  pipedInstanceUrl: 'https://pipedapi.kavin.rocks',
  pipedAutoFailover: true,
  pipedFallbackToPreview: true,
  invidiousInstanceUrl: 'https://invidious.tiekoetter.com',
  invidiousAutoFailover: true,
  invidiousFallbackToPreview: true,
  customApiBaseUrl: '',
  folderTemplate: 'year-album',
  compressionLevel: 'balanced',
  concurrency: 3,
  maxRetries: 3,
  includeArtwork: true,
  includeMetadataJson: true,
  includeM3uPlaylist: true,
  embedAudioTags: true,
  autoDownloadToDisk: true,
};

export type DownloadStatus =
  | 'queued'
  | 'downloading'
  | 'compressing'
  | 'saving'
  | 'completed'
  | 'failed'
  | 'cancelled';

export interface DownloadLogEntry {
  timestamp: string;
  message: string;
  level: 'info' | 'retry' | 'error' | 'done';
}

export interface DownloadJob {
  id: string;
  artist: ArtistSummary;
  albums: AlbumItem[];
  status: DownloadStatus;
  phaseLabel: string;
  totalFiles: number;
  completedFiles: number;
  failedFiles: number;
  retriedFiles: number;
  bytesDownloaded: number;
  zipSizeBytes: number;
  compressionPercent: number;
  overallPercent: number;
  currentFile: string;
  zipFileName: string;
  rootFolderName: string;
  startedAt: string;
  completedAt?: string;
  errorMessage?: string;
  archiveId?: string;
  audioTotalCount?: number;
  audioSavedCount?: number;
  audioFailedCount?: number;
  previewFallbackCount?: number;
  usedPreviewFallback?: boolean;
  canRetryWithPreviews?: boolean;
  logs: DownloadLogEntry[];
}

export interface SavedAlbumRecord extends AlbumItem {
  folderName: string;
  coverZipPath?: string;
  metadataZipPath?: string;
  playlistZipPath?: string;
  audioFilesCount: number;
  failedTracksCount: number;
}

export interface SavedArchive {
  id: string;
  artist: ArtistSummary;
  rootFolderName: string;
  zipFileName: string;
  zipSizeBytes: number;
  albumCount: number;
  trackCount: number;
  audioFileCount: number;
  savedAt: string;
  sourceLabel: string;
  coverUrl?: string;
  folderTemplate: FolderTemplate;
  albums: SavedAlbumRecord[];
}

export interface NowPlayingTrack {
  track: TrackItem;
  album: AlbumItem | SavedAlbumRecord;
  archiveId?: string;
  source: 'stream' | 'local-zip';
  queue: Array<{ track: TrackItem; album: AlbumItem | SavedAlbumRecord; archiveId?: string }>;
  queueIndex: number;
}

export interface ArchiveTreeNode {
  name: string;
  path: string;
  type: 'folder' | 'file';
  kind?: 'audio' | 'artwork' | 'metadata' | 'playlist';
  sizeHint?: string;
  children?: ArchiveTreeNode[];
}

export interface CoverSearchResult {
  id: string;
  title: string;
  subtitle: string;
  url: string;
  thumbnailUrl: string;
}

export interface MixerTrack extends TrackItem {
  artworkUrl?: string;
  originArchiveId?: string;
  originZipPath?: string;
  mixKey: string;
}

export interface MixerDraft {
  title: string;
  albumArtist: string;
  year: string;
  genre: string;
  coverUrl: string;
  coverDataUrl?: string;
  isCompilation: boolean;
  tracks: MixerTrack[];
}
