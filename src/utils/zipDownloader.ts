import JSZip from 'jszip';
import type {
  AlbumItem,
  AppSettings,
  ArtistSummary,
  DownloadJob,
  DownloadLogEntry,
  SavedAlbumRecord,
  SavedArchive,
} from '../types/music';
import {
  buildM3uPlaylist,
  buildZipFileName,
  computeRetryDelay,
  formatAlbumFolderName,
  formatTrackFileName,
  sanitizePathSegment,
} from './archive';
import {
  isDirectCorsMediaHost,
  resolveInvidiousAudioDirect,
  resolvePipedAudioDirect,
} from './apiClient';
import { embedAudioMetadata } from './audioTagger';
import {
  buildInvidiousStreamPath,
  isInvidiousInstanceUnavailableError,
} from './invidious';
import { buildPipedStreamPath, isPipedInstanceUnavailableError } from './piped';
import { getArchiveZipBlob, getMixerAudioBlob, saveArchiveToLocalStorage } from './storage';

type ExternalAudioProvider = 'piped' | 'invidious';

interface FileTask {
  kind: 'artwork' | 'audio';
  albumIndex: number;
  trackIndex?: number;
  url: string;
  previewFallbackUrl?: string;
  pipedVideoId?: string;
  invidiousVideoId?: string;
  originArchiveId?: string;
  originZipPath?: string;
  localBlobId?: string;
  zipPath: string;
  label: string;
}

function nowIso(): string {
  return new Date().toISOString();
}

function buildProxyUrl(rawUrl: string): string {
  const params = new URLSearchParams({ url: rawUrl });
  return `/api/media-proxy?${params.toString()}`;
}

function getProviderLabel(provider: ExternalAudioProvider): string {
  return provider === 'invidious' ? 'Invidious' : 'Piped';
}

function getProviderConfig(provider: ExternalAudioProvider, settings: AppSettings) {
  if (provider === 'invidious') {
    return {
      instanceUrl: settings.invidiousInstanceUrl,
      autoFailover: settings.invidiousAutoFailover,
      fallbackToPreview: settings.invidiousFallbackToPreview,
      label: 'Invidious',
    };
  }
  return {
    instanceUrl: settings.pipedInstanceUrl,
    autoFailover: settings.pipedAutoFailover,
    fallbackToPreview: settings.pipedFallbackToPreview,
    label: 'Piped',
  };
}

function resolveTaskProvider(
  task: Pick<FileTask, 'pipedVideoId' | 'invidiousVideoId' | 'localBlobId' | 'originArchiveId'>,
  settings: AppSettings,
): ExternalAudioProvider | null {
  if (task.localBlobId) return null;
  if (task.invidiousVideoId) return 'invidious';
  if (task.pipedVideoId) return 'piped';
  if (settings.apiSource === 'invidious') return 'invidious';
  if (settings.apiSource === 'piped') return 'piped';
  return null;
}

function isProviderUnavailableError(provider: ExternalAudioProvider, message: string): boolean {
  return provider === 'invidious'
    ? isInvidiousInstanceUnavailableError(message)
    : isPipedInstanceUnavailableError(message);
}

function buildCoverProxyUrl(rawUrl: string): string {
  return `/api/cover-proxy?url=${encodeURIComponent(rawUrl)}`;
}

async function dataUrlToArrayBuffer(dataUrl: string): Promise<ArrayBuffer> {
  const res = await fetch(dataUrl);
  return await res.arrayBuffer();
}

function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    const timer = window.setTimeout(() => resolve(), ms);
    if (signal) {
      signal.addEventListener(
        'abort',
        () => {
          window.clearTimeout(timer);
          reject(new DOMException('Cancelled', 'AbortError'));
        },
        { once: true },
      );
    }
  });
}

async function fetchBufferWithRetry(
  url: string,
  maxRetries: number,
  signal: AbortSignal,
  onRetry: (attempt: number, errorText: string) => void,
): Promise<{ buffer: ArrayBuffer; headers: Headers }> {
  let lastError: unknown;
  for (let attempt = 0; attempt <= maxRetries; attempt += 1) {
    if (signal.aborted) {
      throw new DOMException('Cancelled', 'AbortError');
    }
    try {
      const response = await fetch(url, { signal });
      if (!response.ok) {
        let serverMessage = `HTTP ${response.status}`;
        let isNonJson404 = false;
        try {
          const contentType = (response.headers.get('content-type') || '').toLowerCase();
          if (contentType.includes('json')) {
            const payload = (await response.json()) as { error?: string };
            if (payload?.error) serverMessage = payload.error;
          } else if (response.status === 404) {
            isNonJson404 = true;
            serverMessage = 'API endpoint is unavailable (HTTP 404).';
          }
        } catch {
          // Keep HTTP status message
        }
        const err = new Error(serverMessage) as Error & {
          isNonJson404?: boolean;
          httpStatus?: number;
        };
        err.isNonJson404 = isNonJson404;
        err.httpStatus = response.status;
        throw err;
      }
      return {
        buffer: await response.arrayBuffer(),
        headers: response.headers,
      };
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') {
        throw err;
      }
      lastError = err;
      if ((err as { isNonJson404?: boolean })?.isNonJson404) {
        break;
      }
      if (attempt < maxRetries) {
        const delay = computeRetryDelay(attempt);
        const message = err instanceof Error ? err.message : 'Network error';
        onRetry(attempt + 1, message);
        await sleep(delay, signal);
      }
    }
  }
  throw lastError instanceof Error ? lastError : new Error('Download failed');
}

async function fetchWithRetry(
  url: string,
  maxRetries: number,
  signal: AbortSignal,
  onRetry: (attempt: number, errorText: string) => void,
): Promise<ArrayBuffer> {
  const result = await fetchBufferWithRetry(url, maxRetries, signal, onRetry);
  return result.buffer;
}

async function fetchMediaWithDirectFallback(
  proxyUrl: string,
  directUrl: string,
  maxRetries: number,
  signal: AbortSignal,
  onRetry: (attempt: number, errorText: string) => void,
): Promise<ArrayBuffer> {
  try {
    return await fetchWithRetry(proxyUrl, maxRetries, signal, onRetry);
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') {
      throw err;
    }
    const apiUnavailable =
      Boolean((err as { isNonJson404?: boolean })?.isNonJson404) ||
      (err instanceof Error && err.message.toLowerCase().includes('api endpoint is unavailable'));
    if (apiUnavailable && isDirectCorsMediaHost(directUrl)) {
      return await fetchWithRetry(directUrl, maxRetries, signal, onRetry);
    }
    throw err;
  }
}

async function fetchExternalAudioWithDirectFallback(params: {
  provider: ExternalAudioProvider;
  streamUrl: string;
  artist: string;
  title: string;
  durationMs?: number;
  videoId?: string;
  instanceUrl?: string;
  autoFailover?: boolean;
  maxRetries: number;
  signal: AbortSignal;
  onRetry: (attempt: number, errorText: string) => void;
}): Promise<{ buffer: ArrayBuffer; extension?: string; videoId?: string; quality?: string }> {
  const isInvidious = params.provider === 'invidious';
  try {
    const res = await fetchBufferWithRetry(
      params.streamUrl,
      params.maxRetries,
      params.signal,
      params.onRetry,
    );
    return {
      buffer: res.buffer,
      extension:
        res.headers.get(isInvidious ? 'X-Invidious-Extension' : 'X-Piped-Extension') || undefined,
      videoId:
        res.headers.get(isInvidious ? 'X-Invidious-Video-Id' : 'X-Piped-Video-Id') || undefined,
      quality:
        res.headers.get(isInvidious ? 'X-Invidious-Quality' : 'X-Piped-Quality') || undefined,
    };
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') {
      throw err;
    }
    const typedErr = err as { isNonJson404?: boolean; httpStatus?: number };
    const isMissingRoute =
      Boolean(typedErr?.isNonJson404) ||
      (err instanceof Error && err.message.toLowerCase().includes('api endpoint is unavailable'));
    const shouldTryDirect =
      isMissingRoute ||
      (isInvidious && (typedErr?.httpStatus === 403 || typedErr?.httpStatus === 502));
    if (!shouldTryDirect) {
      throw err;
    }
    const direct = isInvidious
      ? await resolveInvidiousAudioDirect({
          artist: params.artist,
          title: params.title,
          durationMs: params.durationMs,
          videoId: params.videoId,
          instanceUrl: params.instanceUrl,
          autoFailover: params.autoFailover,
          signal: params.signal,
        })
      : await resolvePipedAudioDirect({
          artist: params.artist,
          title: params.title,
          durationMs: params.durationMs,
          videoId: params.videoId,
          instanceUrl: params.instanceUrl,
          autoFailover: params.autoFailover,
          signal: params.signal,
        });
    const buffer = await fetchWithRetry(direct.streamUrl, 0, params.signal, params.onRetry);
    return {
      buffer,
      extension: direct.fileExtension,
      videoId: direct.videoId,
      quality: direct.quality,
    };
  }
}

export function triggerBlobDownload(blob: Blob, fileName: string): void {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = fileName;
  link.rel = 'noopener';
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 5000);
}

export async function downloadArchiveZipToDisk(archive: SavedArchive): Promise<boolean> {
  const blob = await getArchiveZipBlob(archive.id);
  if (!blob) return false;
  triggerBlobDownload(blob, archive.zipFileName);
  return true;
}

export async function exportAlbumSubfolderZip(
  archive: SavedArchive,
  album: SavedAlbumRecord,
): Promise<boolean> {
  const blob = await getArchiveZipBlob(archive.id);
  if (!blob) return false;
  const sourceZip = await JSZip.loadAsync(blob);
  const prefix = `${archive.rootFolderName}/${album.folderName}/`;
  const targetZip = new JSZip();

  const entries: Array<[string, JSZip.JSZipObject]> = [];
  sourceZip.forEach((relativePath, entry) => {
    if (relativePath.startsWith(prefix) && !entry.dir) {
      entries.push([relativePath.slice(prefix.length), entry]);
    }
  });

  if (entries.length === 0) return false;

  for (const [innerPath, entry] of entries) {
    const content = await entry.async('uint8array');
    targetZip.file(`${album.folderName}/${innerPath}`, content);
  }

  const albumBlob = await targetZip.generateAsync({
    type: 'blob',
    compression: 'DEFLATE',
    compressionOptions: { level: 6 },
  });
  const fileName = buildZipFileName(archive.artist.name, 1, album.title);
  triggerBlobDownload(albumBlob, fileName);
  return true;
}

export async function extractFileFromSavedArchive(
  archiveId: string,
  zipPath: string,
  mimeType = 'audio/mp4',
): Promise<string | null> {
  const blob = await getArchiveZipBlob(archiveId);
  if (!blob) return null;
  const zip = await JSZip.loadAsync(blob);
  const file = zip.file(zipPath);
  if (!file) return null;
  const data = await file.async('blob');
  const typedBlob = data.type ? data : new Blob([data], { type: mimeType });
  return URL.createObjectURL(typedBlob);
}

export interface DownloadCompletionMeta {
  audioTotalCount: number;
  audioSavedCount: number;
  audioFailedCount: number;
  previewFallbackCount: number;
  usedPreviewFallback: boolean;
}

export async function runDiscographyZipJob(params: {
  jobId: string;
  artist: ArtistSummary;
  albums: AlbumItem[];
  settings: AppSettings;
  sourceLabel: string;
  signal: AbortSignal;
  onUpdate: (patch: Partial<DownloadJob>) => void;
  onComplete: (archive: SavedArchive, meta: DownloadCompletionMeta) => void;
}): Promise<void> {
  const { jobId, artist, albums, settings, sourceLabel, signal, onUpdate, onComplete } = params;
  const logs: DownloadLogEntry[] = [];
  const pushLog = (message: string, level: DownloadLogEntry['level'] = 'info') => {
    logs.push({ timestamp: nowIso(), message, level });
    if (logs.length > 80) logs.shift();
  };

  const rootFolderName = sanitizePathSegment(artist.name, 'Artist');
  const zipFileName = buildZipFileName(
    artist.name,
    albums.length,
    albums.length === 1 ? albums[0].title : undefined,
  );
  const zip = new JSZip();
  const rootFolder = zip.folder(rootFolderName)!;

  const savedAlbums: SavedAlbumRecord[] = albums.map((album, index) => {
    const folderName = formatAlbumFolderName(album, index, settings.folderTemplate);
    return {
      ...album,
      folderName,
      audioFilesCount: 0,
      failedTracksCount: 0,
      tracks: album.tracks.map((track) => ({ ...track })),
    };
  });

  const artworkTasks: FileTask[] = [];
  const audioTasks: FileTask[] = [];
  const albumCoverBytes = new Map<number, Uint8Array>();

  savedAlbums.forEach((album, albumIndex) => {
    const multiDisc = (album.discCount || 1) > 1;
    if ((settings.includeArtwork || settings.embedAudioTags) && album.artworkUrl) {
      artworkTasks.push({
        kind: 'artwork',
        albumIndex,
        url: album.artworkUrl,
        zipPath: `${rootFolderName}/${album.folderName}/cover.jpg`,
        label: `${album.title} · cover.jpg`,
      });
    }
    album.tracks.forEach((track, trackIndex) => {
      const originMeta = track as typeof track & {
        originArchiveId?: string;
        originZipPath?: string;
      };
      const audioUrl = track.downloadUrl || track.previewUrl || '';
      const useExternalAudio =
        Boolean(track.pipedVideoId) ||
        Boolean(track.invidiousVideoId) ||
        ((settings.apiSource === 'piped' || settings.apiSource === 'invidious') &&
          !track.localBlobId &&
          !originMeta.originArchiveId);
      const fileName = formatTrackFileName(track, multiDisc);
      const zipPath = `${rootFolderName}/${album.folderName}/${fileName}`;
      track.zipPath = zipPath;
      if (
        useExternalAudio ||
        audioUrl ||
        track.localBlobId ||
        (originMeta.originArchiveId && originMeta.originZipPath)
      ) {
        audioTasks.push({
          kind: 'audio',
          albumIndex,
          trackIndex,
          url: audioUrl,
          previewFallbackUrl:
            track.previewUrl &&
            !track.previewUrl.startsWith('/api/piped/') &&
            !track.previewUrl.startsWith('/api/invidious/')
              ? track.previewUrl
              : undefined,
          pipedVideoId: track.pipedVideoId,
          invidiousVideoId: track.invidiousVideoId,
          originArchiveId: originMeta.originArchiveId,
          originZipPath: originMeta.originZipPath,
          localBlobId: track.localBlobId,
          zipPath,
          label: `${album.title} · ${fileName}`,
        });
      }
    });
  });

  const tasks: FileTask[] = [...artworkTasks, ...audioTasks];
  const hasPreviewCandidates = audioTasks.some((t) => Boolean(t.previewFallbackUrl));
  let completedFiles = 0;
  let failedFiles = 0;
  let retriedFiles = 0;
  let bytesDownloaded = 0;
  let audioSavedCount = 0;
  let audioFailedCount = 0;
  let previewFallbackCount = 0;
  let unavailableReason: string | null = null;
  let unavailableProvider: ExternalAudioProvider =
    settings.apiSource === 'invidious' ? 'invidious' : 'piped';
  const totalFiles = tasks.length;

  pushLog(`Preparing ${albums.length} ${albums.length === 1 ? 'release' : 'releases'} (${totalFiles} media files)`);
  onUpdate({
    status: 'downloading',
    phaseLabel: totalFiles > 0 ? 'Downloading artwork & tracks' : 'Packaging metadata',
    totalFiles,
    completedFiles: 0,
    failedFiles: 0,
    retriedFiles: 0,
    bytesDownloaded: 0,
    audioTotalCount: audioTasks.length,
    audioSavedCount: 0,
    audioFailedCount: 0,
    previewFallbackCount: 0,
    canRetryWithPreviews: hasPreviewCandidates,
    overallPercent: totalFiles > 0 ? 1 : 40,
    currentFile: tasks[0]?.label || 'metadata',
    logs: [...logs],
  });

  const emitProgress = (currentFile: string) => {
    const ratio = totalFiles > 0 ? (completedFiles + failedFiles) / totalFiles : 1;
    onUpdate({
      completedFiles,
      failedFiles,
      retriedFiles,
      bytesDownloaded,
      audioSavedCount,
      audioFailedCount,
      previewFallbackCount,
      overallPercent: Math.min(72, Math.round(ratio * 72)),
      currentFile,
      logs: [...logs],
    });
  };

  const zipCache = new Map<string, JSZip>();
  const getLocalZipTrackBuffer = async (archiveId: string, zipPath: string): Promise<ArrayBuffer | null> => {
    let loaded = zipCache.get(archiveId);
    if (!loaded) {
      const blob = await getArchiveZipBlob(archiveId);
      if (!blob) return null;
      loaded = await JSZip.loadAsync(blob);
      zipCache.set(archiveId, loaded);
    }
    const entry = loaded.file(zipPath);
    if (!entry) return null;
    return await entry.async('arraybuffer');
  };

  const runExternalAudioDownload = async (
    task: FileTask,
    album: SavedAlbumRecord,
    provider: ExternalAudioProvider,
  ): Promise<{
    buffer: ArrayBuffer;
    resolvedExt?: string;
    downloadedProvider?: ExternalAudioProvider;
    fellBackToPreview: boolean;
  }> => {
    const track = album.tracks[task.trackIndex!];
    const cfg = getProviderConfig(provider, settings);
    const providerMaxRetries = cfg.autoFailover ? 0 : Math.min(settings.maxRetries, 1);
    const videoId = provider === 'invidious' ? task.invidiousVideoId : task.pipedVideoId;

    const downloadPreview = async () => {
      const previewBuffer = await fetchMediaWithDirectFallback(
        buildProxyUrl(task.previewFallbackUrl!),
        task.previewFallbackUrl!,
        settings.maxRetries,
        signal,
        (attempt, errText) => {
          retriedFiles += 1;
          pushLog(
            `Retry ${attempt}/${settings.maxRetries} preview for ${task.label} (${errText})`,
            'retry',
          );
          emitProgress(task.label);
        },
      );
      return {
        buffer: previewBuffer,
        fellBackToPreview: true,
      };
    };

    if (unavailableReason && unavailableProvider === provider) {
      if (cfg.fallbackToPreview && task.previewFallbackUrl) {
        return await downloadPreview();
      }
      throw new Error(unavailableReason);
    }

    const streamUrl =
      provider === 'invidious'
        ? buildInvidiousStreamPath({
            artist: track.artistName || album.artistName || artist.name,
            title: track.title,
            durationMs: track.durationMs,
            videoId,
            instanceUrl: cfg.instanceUrl,
            autoFailover: cfg.autoFailover,
            download: true,
          })
        : buildPipedStreamPath({
            artist: track.artistName || album.artistName || artist.name,
            title: track.title,
            durationMs: track.durationMs,
            videoId,
            instanceUrl: cfg.instanceUrl,
            autoFailover: cfg.autoFailover,
            download: true,
          });

    try {
      const res = await fetchExternalAudioWithDirectFallback({
        provider,
        streamUrl,
        artist: track.artistName || album.artistName || artist.name,
        title: track.title,
        durationMs: track.durationMs,
        videoId,
        instanceUrl: cfg.instanceUrl,
        autoFailover: cfg.autoFailover,
        maxRetries: providerMaxRetries,
        signal,
        onRetry: (attempt, errText) => {
          retriedFiles += 1;
          pushLog(`Retry ${attempt} via ${cfg.label} for ${task.label} (${errText})`, 'retry');
          emitProgress(task.label);
        },
      });
      if (res.videoId) {
        if (provider === 'invidious') track.invidiousVideoId = res.videoId;
        else track.pipedVideoId = res.videoId;
      }
      if (res.quality) track.streamQuality = res.quality;
      return {
        buffer: res.buffer,
        resolvedExt: res.extension,
        downloadedProvider: provider,
        fellBackToPreview: false,
      };
    } catch (providerErr) {
      if (providerErr instanceof DOMException && providerErr.name === 'AbortError') {
        throw providerErr;
      }
      const reason =
        providerErr instanceof Error ? providerErr.message : `${cfg.label} unavailable`;
      if (isProviderUnavailableError(provider, reason) && !unavailableReason) {
        unavailableReason = reason;
        unavailableProvider = provider;
        pushLog(
          cfg.fallbackToPreview && task.previewFallbackUrl
            ? `${cfg.label} unavailable (${reason}) — switching remaining tracks to 30s catalog previews`
            : `${cfg.label} unavailable (${reason})`,
          'retry',
        );
      }
      if (cfg.fallbackToPreview && task.previewFallbackUrl) {
        return await downloadPreview();
      }
      throw providerErr;
    }
  };

  const processSingleTask = async (task: FileTask) => {
    if (signal.aborted) {
      throw new DOMException('Cancelled', 'AbortError');
    }

    const album = savedAlbums[task.albumIndex];
    const albumFolder = rootFolder.folder(album.folderName)!;

    try {
      let buffer: ArrayBuffer;
      let resolvedExt: string | undefined;
      let downloadedFromProvider: ExternalAudioProvider | undefined;
      let fellBackToPreview = false;

      if (task.kind === 'artwork' && task.url.startsWith('data:image/')) {
        buffer = await dataUrlToArrayBuffer(task.url);
      } else if (task.kind === 'artwork') {
        buffer = await fetchMediaWithDirectFallback(
          buildCoverProxyUrl(task.url),
          task.url,
          settings.maxRetries,
          signal,
          (attempt, errText) => {
            retriedFiles += 1;
            pushLog(`Retry ${attempt}/${settings.maxRetries} for ${task.label} (${errText})`, 'retry');
            emitProgress(task.label);
          },
        );
      } else if (task.localBlobId) {
        const localBlob = await getMixerAudioBlob(task.localBlobId);
        if (!localBlob) {
          throw new Error('Uploaded audio file not found in browser storage');
        }
        buffer = await localBlob.arrayBuffer();
      } else if (task.originArchiveId && task.originZipPath) {
        const localBuffer = await getLocalZipTrackBuffer(task.originArchiveId, task.originZipPath);
        if (localBuffer) {
          buffer = localBuffer;
        } else if (
          (settings.apiSource === 'piped' || settings.apiSource === 'invidious') &&
          task.trackIndex !== undefined
        ) {
          const result = await runExternalAudioDownload(task, album, settings.apiSource);
          buffer = result.buffer;
          resolvedExt = result.resolvedExt;
          downloadedFromProvider = result.downloadedProvider;
          fellBackToPreview = result.fellBackToPreview;
        } else if (task.url) {
          buffer = await fetchMediaWithDirectFallback(
            buildProxyUrl(task.url),
            task.url,
            settings.maxRetries,
            signal,
            (attempt, errText) => {
              retriedFiles += 1;
              pushLog(`Retry ${attempt}/${settings.maxRetries} for ${task.label} (${errText})`, 'retry');
              emitProgress(task.label);
            },
          );
        } else {
          throw new Error('Local track file not found');
        }
      } else if (task.trackIndex !== undefined && resolveTaskProvider(task, settings)) {
        const provider = resolveTaskProvider(task, settings)!;
        const result = await runExternalAudioDownload(task, album, provider);
        buffer = result.buffer;
        resolvedExt = result.resolvedExt;
        downloadedFromProvider = result.downloadedProvider;
        fellBackToPreview = result.fellBackToPreview;
      } else {
        buffer = await fetchMediaWithDirectFallback(
          buildProxyUrl(task.url),
          task.url,
          settings.maxRetries,
          signal,
          (attempt, errText) => {
            retriedFiles += 1;
            pushLog(`Retry ${attempt}/${settings.maxRetries} for ${task.label} (${errText})`, 'retry');
            emitProgress(task.label);
          },
        );
      }

      bytesDownloaded += buffer.byteLength;
      if (task.kind === 'artwork') {
        const artBytes = new Uint8Array(buffer);
        albumCoverBytes.set(task.albumIndex, artBytes);
        if (settings.includeArtwork) {
          albumFolder.file('cover.jpg', artBytes);
          album.coverZipPath = task.zipPath;
        }
      } else if (task.trackIndex !== undefined) {
        const track = album.tracks[task.trackIndex];
        if (downloadedFromProvider) {
          track.isPreview = false;
          track.sourceType = downloadedFromProvider;
          if (resolvedExt && /^[a-z0-9]{2,5}$/i.test(resolvedExt)) {
            track.fileExtension = resolvedExt.toLowerCase();
          }
        } else if (fellBackToPreview) {
          track.isPreview = true;
          track.sourceType = 'preview';
          previewFallbackCount += 1;
        }

        const multiDisc = (album.discCount || 1) > 1;
        const fileName = formatTrackFileName(track, multiDisc);
        track.zipPath = `${rootFolderName}/${album.folderName}/${fileName}`;
        let fileData: Uint8Array | ArrayBuffer = buffer;

        if (settings.embedAudioTags && (track.fileExtension === 'm4a' || track.fileExtension === 'mp3')) {
          const discNum = Math.max(1, track.discNumber || 1);
          const totalDiscs = Math.max(
            album.discCount || 1,
            ...album.tracks.map((t) => t.discNumber || 1),
          );
          const tracksOnDisc = album.tracks.filter(
            (t) => Math.max(1, t.discNumber || 1) === discNum,
          );
          const totalTracksForDisc =
            totalDiscs > 1
              ? Math.max(
                  tracksOnDisc.length,
                  ...tracksOnDisc.map((t) => t.trackNumber || 1),
                )
              : Math.max(album.trackCount || 0, album.tracks.length);

          fileData = embedAudioMetadata(buffer, track.fileExtension, {
            title: track.title,
            artist: track.artistName || album.artistName || artist.name,
            albumArtist: album.artistName || artist.name,
            album: album.title,
            year: album.year,
            releaseDate: album.releaseDate,
            genre: album.genre || artist.genre,
            trackNumber: track.trackNumber || task.trackIndex + 1,
            totalTracks: totalTracksForDisc,
            discNumber: discNum,
            totalDiscs,
            copyright: album.copyright,
            isCompilation: album.releaseType === 'compilation',
            coverData: albumCoverBytes.get(task.albumIndex),
          });
        }

        albumFolder.file(fileName, fileData);
        track.sizeBytes = fileData instanceof Uint8Array ? fileData.byteLength : fileData.byteLength;
        album.audioFilesCount += 1;
        audioSavedCount += 1;
      }
      completedFiles += 1;
      emitProgress(task.label);
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') {
        throw err;
      }
      failedFiles += 1;
      if (task.kind === 'audio') {
        album.failedTracksCount += 1;
        audioFailedCount += 1;
      }
      const reason = err instanceof Error ? err.message : 'Unknown error';
      pushLog(`Skipped ${task.label}: ${reason}`, 'error');
      emitProgress(task.label);
    }
  };

  const runBatch = async (batch: FileTask[]) => {
    if (batch.length === 0) return;
    let cursor = 0;
    const workerCount = Math.max(1, Math.min(settings.concurrency, batch.length));

    const runWorker = async () => {
      while (cursor < batch.length) {
        const task = batch[cursor];
        cursor += 1;
        await processSingleTask(task);
      }
    };

    await Promise.all(Array.from({ length: workerCount }, () => runWorker()));
  };

  // Download album artwork first so every audio file can embed its cover art immediately
  await runBatch(artworkTasks);
  if (audioTasks.length > 0) {
    const activeProvider: ExternalAudioProvider | null =
      settings.apiSource === 'invidious'
        ? 'invidious'
        : settings.apiSource === 'piped'
          ? 'piped'
          : null;
    onUpdate({
      phaseLabel: activeProvider
        ? `Resolving & downloading full tracks via ${getProviderLabel(activeProvider)}`
        : settings.embedAudioTags
          ? 'Downloading & tagging tracks for iTunes'
          : 'Downloading tracks',
    });

    const firstExternalIndex = audioTasks.findIndex(
      (t) => !t.localBlobId && !t.originArchiveId && Boolean(resolveTaskProvider(t, settings)),
    );

    if (firstExternalIndex >= 0) {
      // Probe the external audio provider with the first track before spawning concurrent workers
      const firstExternalTask = audioTasks[firstExternalIndex];
      const probeProvider = resolveTaskProvider(firstExternalTask, settings)!;
      const probeCfg = getProviderConfig(probeProvider, settings);
      await processSingleTask(firstExternalTask);

      const remaining = audioTasks.filter((_, idx) => idx !== firstExternalIndex);
      if (unavailableReason && !probeCfg.fallbackToPreview) {
        onUpdate({ logs: [...logs] });
        const failedLabel = getProviderLabel(unavailableProvider);
        throw new Error(
          hasPreviewCandidates
            ? `No audio files could be downloaded because ${failedLabel} is currently unavailable (${unavailableReason}). Click "Download 30s Previews" to save playable tracks, or configure a working ${failedLabel} instance in Settings.`
            : `No audio files could be downloaded because ${failedLabel} is currently unavailable (${unavailableReason}). Configure a working ${failedLabel} instance in Settings and retry.`,
        );
      }
      if (unavailableReason && probeCfg.fallbackToPreview) {
        onUpdate({
          phaseLabel: `Downloading 30s catalog previews (${getProviderLabel(unavailableProvider)} unavailable)`,
        });
      }
      await runBatch(remaining);
    } else {
      await runBatch(audioTasks);
    }
  }

  if (signal.aborted) {
    throw new DOMException('Cancelled', 'AbortError');
  }

  // Write subfolder metadata JSON and M3U playlists
  for (const album of savedAlbums) {
    const albumFolder = rootFolder.folder(album.folderName)!;
    if (settings.includeMetadataJson) {
      const metadataPath = `${rootFolderName}/${album.folderName}/album.json`;
      albumFolder.file(
        'album.json',
        JSON.stringify(
          {
            title: album.title,
            artist: album.artistName,
            releaseDate: album.releaseDate,
            year: album.year,
            genre: album.genre,
            type: album.releaseType,
            trackCount: album.tracks.length,
            audioFilesIncluded: album.audioFilesCount,
            copyright: album.copyright,
            source: sourceLabel,
            tracks: album.tracks.map((t) => ({
              trackNumber: t.trackNumber,
              discNumber: t.discNumber,
              title: t.title,
              durationMs: t.durationMs,
              file: t.zipPath ? t.zipPath.split('/').pop() : undefined,
              sizeBytes: t.sizeBytes,
              isPreview: Boolean(t.isPreview),
              sourceType: t.sourceType,
            })),
          },
          null,
          2,
        ),
      );
      album.metadataZipPath = metadataPath;
    }

    if (settings.includeM3uPlaylist && album.tracks.length > 0) {
      const playlistPath = `${rootFolderName}/${album.folderName}/tracklist.m3u`;
      albumFolder.file('tracklist.m3u', buildM3uPlaylist(album));
      album.playlistZipPath = playlistPath;
    }
  }

  if (settings.includeMetadataJson) {
    rootFolder.file(
      'discography.json',
      JSON.stringify(
        {
          artist: artist.name,
          genre: artist.genre,
          source: sourceLabel,
          archivedAt: nowIso(),
          releaseCount: savedAlbums.length,
          totalTracks: savedAlbums.reduce((sum, a) => sum + a.tracks.length, 0),
          folderTemplate: settings.folderTemplate,
          releases: savedAlbums.map((a) => ({
            folder: a.folderName,
            title: a.title,
            year: a.year,
            type: a.releaseType,
            tracks: a.tracks.length,
            audioFilesIncluded: a.audioFilesCount,
          })),
        },
        null,
        2,
      ),
    );
  }

  if (audioTasks.length > 0 && audioSavedCount === 0) {
    const failedLabel = getProviderLabel(unavailableProvider);
    const baseReason = unavailableReason
      ? `${failedLabel} is currently unavailable (${unavailableReason}).`
      : 'None of the audio tracks could be fetched from the selected source.';
    onUpdate({
      audioTotalCount: audioTasks.length,
      audioSavedCount: 0,
      audioFailedCount,
      previewFallbackCount,
      canRetryWithPreviews: hasPreviewCandidates,
      logs: [...logs],
    });
    throw new Error(
      hasPreviewCandidates
        ? `No audio files could be downloaded. ${baseReason} Click "Download 30s Previews" to save playable tracks, or update your audio source in Settings.`
        : `No audio files could be downloaded. ${baseReason} Check your audio source in Settings and try again.`,
    );
  }

  pushLog('Compressing archive subfolders into ZIP');
  onUpdate({
    status: 'compressing',
    phaseLabel: 'Compressing ZIP archive',
    currentFile: zipFileName,
    overallPercent: 74,
    compressionPercent: 0,
    logs: [...logs],
  });

  const deflateLevel =
    settings.compressionLevel === 'fast'
      ? 1
      : settings.compressionLevel === 'maximum'
        ? 9
        : 6;

  const zipBlob = await zip.generateAsync(
    {
      type: 'blob',
      compression: 'DEFLATE',
      compressionOptions: { level: deflateLevel },
    },
    (metadata) => {
      const pct = Math.round(metadata.percent);
      onUpdate({
        compressionPercent: pct,
        overallPercent: Math.min(94, 74 + Math.round(pct * 0.2)),
        currentFile: metadata.currentFile || zipFileName,
      });
    },
  );

  if (signal.aborted) {
    throw new DOMException('Cancelled', 'AbortError');
  }

  onUpdate({
    status: 'saving',
    phaseLabel: 'Saving archive to local storage',
    zipSizeBytes: zipBlob.size,
    overallPercent: 96,
    logs: [...logs],
  });

  const totalAudioFiles = savedAlbums.reduce((acc, a) => acc + a.audioFilesCount, 0);
  const usedPreviewFallback = previewFallbackCount > 0;
  const effectiveSourceLabel =
    usedPreviewFallback && previewFallbackCount === totalAudioFiles
      ? 'Open Music Catalog (30s Previews)'
      : sourceLabel;

  const unavailableLabel = getProviderLabel(unavailableProvider);
  const completionPhaseLabel =
    audioFailedCount > 0
      ? 'Saved with skipped tracks'
      : usedPreviewFallback
        ? previewFallbackCount === totalAudioFiles
          ? `Saved 30s previews (${unavailableLabel} unavailable)`
          : 'Saved (mixed full audio & 30s previews)'
        : 'Saved to local storage';

  const completionNotice =
    usedPreviewFallback && unavailableReason
      ? `${unavailableLabel} was unavailable, so ${previewFallbackCount} playable 30s catalog preview ${previewFallbackCount === 1 ? 'track was' : 'tracks were'} saved instead. Add a working ${unavailableLabel} instance in Settings for full-length songs.`
      : audioFailedCount > 0
        ? `${audioFailedCount} of ${audioTasks.length} audio tracks could not be downloaded.`
        : undefined;

  const archiveId = `${artist.id}-${Date.now()}`;
  const totalTrackCount = savedAlbums.reduce((acc, a) => acc + a.tracks.length, 0);

  const archiveRecord: SavedArchive = {
    id: archiveId,
    artist,
    rootFolderName,
    zipFileName,
    zipSizeBytes: zipBlob.size,
    albumCount: savedAlbums.length,
    trackCount: totalTrackCount,
    audioFileCount: totalAudioFiles,
    savedAt: nowIso(),
    sourceLabel: effectiveSourceLabel,
    coverUrl: savedAlbums.find((a) => a.artworkUrl)?.artworkUrl || artist.artworkUrl,
    folderTemplate: settings.folderTemplate,
    albums: savedAlbums,
  };

  await saveArchiveToLocalStorage(archiveRecord, zipBlob);

  if (settings.autoDownloadToDisk) {
    triggerBlobDownload(zipBlob, zipFileName);
  }

  pushLog(
    `Saved ${zipFileName} (${totalAudioFiles} audio files${previewFallbackCount > 0 ? `, ${previewFallbackCount} 30s previews` : ''}, ${failedFiles} skipped)`,
    audioFailedCount > 0 || usedPreviewFallback ? 'retry' : 'done',
  );

  onUpdate({
    status: 'completed',
    phaseLabel: completionPhaseLabel,
    errorMessage: completionNotice,
    archiveId,
    audioTotalCount: audioTasks.length,
    audioSavedCount: totalAudioFiles,
    audioFailedCount,
    previewFallbackCount,
    usedPreviewFallback,
    canRetryWithPreviews: hasPreviewCandidates,
    zipSizeBytes: zipBlob.size,
    compressionPercent: 100,
    overallPercent: 100,
    completedAt: nowIso(),
    logs: [...logs],
  });

  onComplete(archiveRecord, {
    audioTotalCount: audioTasks.length,
    audioSavedCount: totalAudioFiles,
    audioFailedCount,
    previewFallbackCount,
    usedPreviewFallback,
  });
}
