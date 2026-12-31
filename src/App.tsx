import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { CheckCircle2, AlertCircle, X } from 'lucide-react';
import type {
  AlbumItem,
  AppSettings,
  ArtistSummary,
  DiscographyData,
  DownloadJob,
  MixerDraft,
  MixerTrack,
  NowPlayingTrack,
  SavedAlbumRecord,
  SavedArchive,
  TrackItem,
} from './types/music';
import {
  fetchOpenCatalogDiscographyDirect,
  safeReadJson,
  searchOpenCatalogDirect,
} from './utils/apiClient';
import {
  buildMixedAlbum,
  buildZipFileName,
  hasMultipleArtists,
  reorderList,
  sanitizePathSegment,
} from './utils/archive';
import {
  clearAllSavedArchives,
  clearMixerAudioBlobs,
  createDefaultMixerDraft,
  deleteMixerAudioBlob,
  deleteSavedArchive,
  listSavedArchives,
  loadMixerDraft,
  loadSettings,
  saveMixerDraft,
  saveSettings,
} from './utils/storage';
import {
  downloadArchiveZipToDisk,
  exportAlbumSubfolderZip,
  runDiscographyZipJob,
} from './utils/zipDownloader';
import { AudioPlayer } from './components/AudioPlayer';
import { ConfirmDialog } from './components/ConfirmDialog';
import { DiscoverView } from './components/DiscoverView';
import { DownloadsView } from './components/DownloadsView';
import { LibraryView } from './components/LibraryView';
import { PlaylistMixerView } from './components/PlaylistMixerView';
import { Sidebar, type NavSection } from './components/Sidebar';
import { SettingsModal } from './components/SettingsModal';
import { TopBar } from './components/TopBar';

interface ToastState {
  id: number;
  message: string;
  tone: 'success' | 'error';
}

export default function App() {
  const [activeSection, setActiveSection] = useState<NavSection>('discover');
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [settings, setSettings] = useState<AppSettings>(() => loadSettings());

  // Discover state
  const [query, setQuery] = useState('');
  const [searching, setSearching] = useState(false);
  const [hasSearched, setHasSearched] = useState(false);
  const [searchError, setSearchError] = useState<string | null>(null);
  const [searchResults, setSearchResults] = useState<ArtistSummary[]>([]);
  const [selectedDiscography, setSelectedDiscography] = useState<DiscographyData | null>(null);
  const [loadingDiscography, setLoadingDiscography] = useState(false);
  const [discographyError, setDiscographyError] = useState<string | null>(null);

  // Library state
  const [archives, setArchives] = useState<SavedArchive[]>([]);
  const [selectedArchive, setSelectedArchive] = useState<SavedArchive | null>(null);

  // Downloads state
  const [jobs, setJobs] = useState<DownloadJob[]>([]);
  const abortControllersRef = useRef<Map<string, AbortController>>(new Map());

  // Audio player state
  const [nowPlaying, setNowPlaying] = useState<NowPlayingTrack | null>(null);

  // Playlist Mixer state
  const [mixerDraft, setMixerDraft] = useState<MixerDraft>(() => loadMixerDraft());
  const [confirmClearMix, setConfirmClearMix] = useState(false);

  // Dialog & toast state
  const [archiveToDelete, setArchiveToDelete] = useState<SavedArchive | null>(null);
  const [confirmClearAll, setConfirmClearAll] = useState(false);
  const [toast, setToast] = useState<ToastState | null>(null);

  useEffect(() => {
    saveMixerDraft(mixerDraft);
  }, [mixerDraft]);

  const showToast = useCallback((message: string, tone: 'success' | 'error' = 'success') => {
    const id = Date.now();
    setToast({ id, message, tone });
    window.setTimeout(() => {
      setToast((prev) => (prev?.id === id ? null : prev));
    }, 4200);
  }, []);

  useEffect(() => {
    void listSavedArchives().then(setArchives);
  }, []);

  const activeSourceLabel = useMemo(() => {
    if (settings.apiSource === 'piped') {
      return 'Piped Full Audio';
    }
    if (settings.apiSource === 'kadhan-custom' && settings.customApiBaseUrl.trim()) {
      return 'Custom API';
    }
    return 'Open Music Catalog';
  }, [settings.apiSource, settings.customApiBaseUrl]);

  const totalArchiveBytes = useMemo(
    () => archives.reduce((sum, a) => sum + a.zipSizeBytes, 0),
    [archives],
  );

  const activeDownloadsCount = useMemo(
    () =>
      jobs.filter(
        (j) =>
          j.status === 'queued' ||
          j.status === 'downloading' ||
          j.status === 'compressing' ||
          j.status === 'saving',
      ).length,
    [jobs],
  );

  const handleSaveSettings = (next: AppSettings) => {
    setSettings(next);
    saveSettings(next);
    showToast('Settings saved.');
  };

  const handleSearch = useCallback(
    async (rawTerm: string) => {
      const term = rawTerm.trim();
      if (!term) return;

      setActiveSection('discover');
      setSelectedDiscography(null);
      setDiscographyError(null);
      setSearching(true);
      setSearchError(null);
      setHasSearched(true);

      try {
        const params = new URLSearchParams({ q: term });
        const useCustomApi =
          settings.apiSource === 'kadhan-custom' && Boolean(settings.customApiBaseUrl.trim());
        if (useCustomApi) {
          params.set('customBase', settings.customApiBaseUrl.trim());
        }
        const res = await fetch(`/api/search?${params.toString()}`);
        const parsed = await safeReadJson<{ artists?: ArtistSummary[]; error?: string }>(res);
        if (!parsed.isJson && !useCustomApi) {
          const directArtists = await searchOpenCatalogDirect(term);
          setSearchResults(directArtists);
          return;
        }
        if (!parsed.ok || !parsed.data) {
          throw new Error(parsed.error || `Search failed (${res.status}).`);
        }
        setSearchResults(parsed.data.artists || []);
      } catch (err) {
        setSearchResults([]);
        setSearchError(err instanceof Error ? err.message : 'Unable to search catalog.');
      } finally {
        setSearching(false);
      }
    },
    [settings.apiSource, settings.customApiBaseUrl],
  );

  const handleSelectArtist = useCallback(
    async (artist: ArtistSummary) => {
      setLoadingDiscography(true);
      setDiscographyError(null);
      setSelectedDiscography(null);

      try {
        const params = new URLSearchParams();
        const useCustomApi =
          settings.apiSource === 'kadhan-custom' && Boolean(settings.customApiBaseUrl.trim());
        if (settings.apiSource === 'piped') {
          params.set('mode', 'piped');
        } else if (useCustomApi) {
          params.set('customBase', settings.customApiBaseUrl.trim());
        }
        const qs = params.toString();
        const res = await fetch(
          `/api/artist/${encodeURIComponent(artist.id)}/discography${qs ? `?${qs}` : ''}`,
        );
        const parsed = await safeReadJson<DiscographyData & { error?: string }>(res);
        if (!parsed.isJson && !useCustomApi) {
          const directDiscography = await fetchOpenCatalogDiscographyDirect(artist.id);
          setSelectedDiscography(directDiscography);
          return;
        }
        if (!parsed.ok || !parsed.data) {
          throw new Error(parsed.error || `Could not load discography (${res.status}).`);
        }
        setSelectedDiscography(parsed.data);
      } catch (err) {
        setDiscographyError(
          err instanceof Error ? err.message : 'Failed to scrape artist discography.',
        );
      } finally {
        setLoadingDiscography(false);
      }
    },
    [settings.apiSource, settings.customApiBaseUrl],
  );

  const patchJob = useCallback((jobId: string, patch: Partial<DownloadJob>) => {
    setJobs((prev) => prev.map((job) => (job.id === jobId ? { ...job, ...patch } : job)));
  }, []);

  const handleStartDownload = useCallback(
    (
      artist: ArtistSummary,
      albums: AlbumItem[],
      sourceLabel: string,
      overrideSettings?: AppSettings,
    ) => {
      if (albums.length === 0) return;

      const effectiveSettings = overrideSettings || settings;
      const jobId = `job-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
      const controller = new AbortController();
      abortControllersRef.current.set(jobId, controller);

      const newJob: DownloadJob = {
        id: jobId,
        artist,
        albums,
        status: 'queued',
        phaseLabel: 'Queued',
        totalFiles: 0,
        completedFiles: 0,
        failedFiles: 0,
        retriedFiles: 0,
        bytesDownloaded: 0,
        zipSizeBytes: 0,
        compressionPercent: 0,
        overallPercent: 0,
        currentFile: '',
        zipFileName: buildZipFileName(
          artist.name,
          albums.length,
          albums.length === 1 ? albums[0].title : undefined,
        ),
        rootFolderName: sanitizePathSegment(artist.name, 'Artist'),
        startedAt: new Date().toISOString(),
        logs: [],
      };

      setJobs((prev) => [newJob, ...prev]);
      setActiveSection('downloads');

      void runDiscographyZipJob({
        jobId,
        artist,
        albums,
        settings: effectiveSettings,
        sourceLabel,
        signal: controller.signal,
        onUpdate: (patch) => patchJob(jobId, patch),
        onComplete: (archive, meta) => {
          abortControllersRef.current.delete(jobId);
          setArchives((prev) => [archive, ...prev.filter((a) => a.id !== archive.id)]);
          if (meta.audioTotalCount > 0 && meta.audioSavedCount === 0) {
            showToast(
              `Saved ${archive.artist.name} with 0 audio files — Piped was unavailable.`,
              'error',
            );
          } else if (meta.usedPreviewFallback) {
            showToast(
              `Saved ${meta.audioSavedCount} 30s preview ${
                meta.audioSavedCount === 1 ? 'track' : 'tracks'
              } for ${archive.artist.name} (Piped was unavailable).`,
            );
          } else if (meta.audioFailedCount > 0) {
            showToast(
              `Saved ${meta.audioSavedCount}/${meta.audioTotalCount} audio tracks for ${archive.artist.name} (${meta.audioFailedCount} skipped).`,
            );
          } else {
            showToast(
              `Saved ${archive.artist.name} (${archive.albumCount} ${
                archive.albumCount === 1 ? 'album folder' : 'album folders'
              }) to local storage.`,
            );
          }
        },
      }).catch((err) => {
        abortControllersRef.current.delete(jobId);
        if (err instanceof DOMException && err.name === 'AbortError') {
          patchJob(jobId, {
            status: 'cancelled',
            phaseLabel: 'Cancelled',
            errorMessage: 'Download cancelled by user.',
          });
        } else {
          const message = err instanceof Error ? err.message : 'Download failed.';
          patchJob(jobId, {
            status: 'failed',
            phaseLabel: 'Failed',
            errorMessage: message,
          });
          showToast(message, 'error');
        }
      });
    },
    [patchJob, settings, showToast],
  );

  const handleCancelJob = (jobId: string) => {
    const controller = abortControllersRef.current.get(jobId);
    if (controller) {
      controller.abort();
      abortControllersRef.current.delete(jobId);
    }
  };

  const handleRetryJob = (job: DownloadJob) => {
    setJobs((prev) => prev.filter((j) => j.id !== job.id));
    handleStartDownload(job.artist, job.albums, activeSourceLabel);
  };

  const handleRetryWithPreviews = (job: DownloadJob) => {
    setJobs((prev) => prev.filter((j) => j.id !== job.id));
    handleStartDownload(
      job.artist,
      job.albums,
      'Open Music Catalog (30s Previews)',
      { ...settings, apiSource: 'open-catalog' },
    );
  };

  const handleRemoveJob = (jobId: string) => {
    setJobs((prev) => prev.filter((j) => j.id !== jobId));
  };

  const handleClearFinishedJobs = () => {
    setJobs((prev) =>
      prev.filter(
        (j) =>
          j.status === 'queued' ||
          j.status === 'downloading' ||
          j.status === 'compressing' ||
          j.status === 'saving',
      ),
    );
  };

  const handleOpenArchiveById = (archiveId: string) => {
    const match = archives.find((a) => a.id === archiveId);
    if (match) {
      setSelectedArchive(match);
      setActiveSection('library');
    }
  };

  const handleDownloadFullZip = async (archive: SavedArchive) => {
    const ok = await downloadArchiveZipToDisk(archive);
    if (ok) {
      showToast(`Exported ${archive.zipFileName}.`);
    } else {
      showToast('Saved ZIP data could not be found in local storage.', 'error');
    }
  };

  const handleDownloadArchiveById = async (archiveId: string) => {
    const match = archives.find((a) => a.id === archiveId);
    if (match) {
      await handleDownloadFullZip(match);
    }
  };

  const handleExportAlbumZip = async (archive: SavedArchive, album: SavedAlbumRecord) => {
    const ok = await exportAlbumSubfolderZip(archive, album);
    if (ok) {
      showToast(`Exported ${album.title} subfolder ZIP.`);
    } else {
      showToast('Album subfolder files were not found in this archive.', 'error');
    }
  };

  const handleConfirmDeleteArchive = async () => {
    if (!archiveToDelete) return;
    const target = archiveToDelete;
    setArchiveToDelete(null);
    await deleteSavedArchive(target.id);
    setArchives((prev) => prev.filter((a) => a.id !== target.id));
    if (selectedArchive?.id === target.id) {
      setSelectedArchive(null);
    }
    if (nowPlaying?.archiveId === target.id) {
      setNowPlaying(null);
    }
    showToast(`Deleted ${target.artist.name} archive.`);
  };

  const handleConfirmClearAll = async () => {
    setConfirmClearAll(false);
    await clearAllSavedArchives();
    setArchives([]);
    setSelectedArchive(null);
    if (nowPlaying?.source === 'local-zip') {
      setNowPlaying(null);
    }
    setSettingsOpen(false);
    showToast('Cleared all local ZIP archives.');
  };

  const handlePlayStreamTrack = (
    track: TrackItem,
    album: AlbumItem,
    queue: Array<{ track: TrackItem; album: AlbumItem }>,
    index: number,
  ) => {
    setNowPlaying({
      track,
      album,
      source: 'stream',
      queue,
      queueIndex: index,
    });
  };

  const handlePlayLocalTrack = (
    track: TrackItem,
    album: SavedAlbumRecord,
    archiveId: string,
    queue: Array<{ track: TrackItem; album: SavedAlbumRecord; archiveId: string }>,
    index: number,
  ) => {
    setNowPlaying({
      track,
      album,
      archiveId,
      source: 'local-zip',
      queue,
      queueIndex: index,
    });
  };

  const handlePrevTrack = () => {
    if (!nowPlaying || nowPlaying.queueIndex <= 0) return;
    const nextIdx = nowPlaying.queueIndex - 1;
    const item = nowPlaying.queue[nextIdx];
    setNowPlaying({
      ...nowPlaying,
      track: item.track,
      album: item.album,
      archiveId: item.archiveId,
      queueIndex: nextIdx,
    });
  };

  const handleNextTrack = () => {
    if (!nowPlaying || nowPlaying.queueIndex >= nowPlaying.queue.length - 1) return;
    const nextIdx = nowPlaying.queueIndex + 1;
    const item = nowPlaying.queue[nextIdx];
    setNowPlaying({
      ...nowPlaying,
      track: item.track,
      album: item.album,
      archiveId: item.archiveId,
      queueIndex: nextIdx,
    });
  };

  const handleAddTrackToMix = useCallback(
    (track: MixerTrack) => {
      let added = false;
      setMixerDraft((prev) => {
        if (prev.tracks.some((t) => t.id === track.id)) return prev;
        added = true;
        const nextTracks = [...prev.tracks, track];
        const multi = hasMultipleArtists(nextTracks);
        return {
          ...prev,
          tracks: nextTracks,
          isCompilation: multi ? true : prev.isCompilation,
        };
      });
      if (added) {
        showToast(`Added "${track.title}" to Playlist Mixer.`);
      } else {
        showToast(`"${track.title}" is already in your mix.`);
      }
    },
    [showToast],
  );

  const handleRemoveTrackFromMix = useCallback(
    (mixKey: string) => {
      const removed = mixerDraft.tracks.find((t) => t.mixKey === mixKey);
      if (removed?.localBlobId) {
        void deleteMixerAudioBlob(removed.localBlobId);
      }
      setMixerDraft((prev) => ({
        ...prev,
        tracks: prev.tracks.filter((t) => t.mixKey !== mixKey),
      }));
    },
    [mixerDraft.tracks],
  );

  const handleMoveMixTrack = useCallback((fromIndex: number, toIndex: number) => {
    setMixerDraft((prev) => ({
      ...prev,
      tracks: reorderList(prev.tracks, fromIndex, toIndex),
    }));
  }, []);

  const handleConfirmClearMix = () => {
    setConfirmClearMix(false);
    void clearMixerAudioBlobs();
    setMixerDraft(createDefaultMixerDraft());
    showToast('Cleared Playlist Mixer draft.');
  };

  const handleBuildMixedAlbum = () => {
    const coverSrc = mixerDraft.coverDataUrl || mixerDraft.coverUrl;
    const mixId = `mix-${Date.now()}`;
    const album = buildMixedAlbum({
      id: mixId,
      title: mixerDraft.title,
      albumArtist: mixerDraft.albumArtist,
      year: mixerDraft.year,
      genre: mixerDraft.genre,
      coverUrl: coverSrc,
      isCompilation: mixerDraft.isCompilation,
      tracks: mixerDraft.tracks,
    });
    const mixArtist: ArtistSummary = {
      id: `mix-${mixId}`,
      name: album.artistName,
      genre: album.genre,
      source: 'open-catalog',
      artworkUrl: coverSrc || undefined,
      albumCount: 1,
    };
    handleStartDownload(mixArtist, [album], 'Playlist Mixer');
  };

  const handlePlayMixerTrack = (
    track: TrackItem,
    album: AlbumItem | SavedAlbumRecord,
    queue: Array<{ track: TrackItem; album: AlbumItem | SavedAlbumRecord; archiveId?: string }>,
    index: number,
    source: 'stream' | 'local-zip',
    archiveId?: string,
  ) => {
    setNowPlaying({
      track,
      album,
      archiveId,
      source,
      queue,
      queueIndex: index,
    });
  };

  const topBarSectionLabel =
    activeSection === 'discover'
      ? 'Discover'
      : activeSection === 'library'
        ? 'Local Library'
        : activeSection === 'mixer'
          ? 'Playlist Mixer'
          : 'Downloads';

  const topBarDetailLabel =
    activeSection === 'discover' && selectedDiscography
      ? selectedDiscography.artist.name
      : activeSection === 'library' && selectedArchive
        ? selectedArchive.artist.name
        : undefined;

  const handleTopBarBack = () => {
    if (activeSection === 'discover') setSelectedDiscography(null);
    if (activeSection === 'library') setSelectedArchive(null);
  };

  return (
    <div className="flex min-h-screen bg-[#0B0C0E] text-[#F3F4F6]">
      <Sidebar
        activeSection={activeSection}
        onSelectSection={(section) => {
          setActiveSection(section);
          if (section === 'library') setSelectedArchive(null);
        }}
        libraryCount={archives.length}
        mixerCount={mixerDraft.tracks.length}
        activeDownloadsCount={activeDownloadsCount}
        totalArchiveBytes={totalArchiveBytes}
        sourceLabel={activeSourceLabel}
        onOpenSettings={() => setSettingsOpen(true)}
        mobileOpen={mobileMenuOpen}
        onCloseMobile={() => setMobileMenuOpen(false)}
      />

      <div className="flex min-w-0 flex-1 flex-col">
        <TopBar
          sectionLabel={topBarSectionLabel}
          detailLabel={topBarDetailLabel}
          onBackDetail={topBarDetailLabel ? handleTopBarBack : undefined}
          onOpenMobileMenu={() => setMobileMenuOpen(true)}
          onOpenSettings={() => setSettingsOpen(true)}
        />

        <main
          className={`mx-auto w-full max-w-[1280px] flex-1 px-4 py-6 sm:px-6 sm:py-8 lg:px-8 ${
            nowPlaying ? 'pb-28' : 'pb-12'
          }`}
        >
          {activeSection === 'discover' ? (
            <DiscoverView
              query={query}
              onQueryChange={setQuery}
              onSearch={handleSearch}
              searching={searching}
              searchError={searchError}
              searchResults={searchResults}
              hasSearched={hasSearched}
              selectedDiscography={selectedDiscography}
              loadingDiscography={loadingDiscography}
              discographyError={discographyError}
              onSelectArtist={handleSelectArtist}
              onClearDiscography={() => {
                setSelectedDiscography(null);
                setDiscographyError(null);
              }}
              onStartDownload={handleStartDownload}
              onAddTrackToMix={handleAddTrackToMix}
              onPlayTrack={handlePlayStreamTrack}
              onOpenSettings={() => setSettingsOpen(true)}
              settings={settings}
              activeSourceLabel={activeSourceLabel}
            />
          ) : activeSection === 'library' ? (
            <LibraryView
              archives={archives}
              selectedArchive={selectedArchive}
              onSelectArchive={setSelectedArchive}
              onDownloadFullZip={handleDownloadFullZip}
              onExportAlbumZip={handleExportAlbumZip}
              onRequestDelete={setArchiveToDelete}
              onAddTrackToMix={handleAddTrackToMix}
              onPlayTrack={handlePlayLocalTrack}
              onGoDiscover={() => setActiveSection('discover')}
            />
          ) : activeSection === 'mixer' ? (
            <PlaylistMixerView
              draft={mixerDraft}
              settings={settings}
              onUpdateDraft={setMixerDraft}
              onAddTrack={handleAddTrackToMix}
              onRemoveTrack={handleRemoveTrackFromMix}
              onMoveTrack={handleMoveMixTrack}
              onRequestClearMix={() => setConfirmClearMix(true)}
              onBuildMixedAlbum={handleBuildMixedAlbum}
              savedArchives={archives}
              onPlayPreview={handlePlayMixerTrack}
            />
          ) : (
            <DownloadsView
              jobs={jobs}
              onCancelJob={handleCancelJob}
              onRetryJob={handleRetryJob}
              onRetryWithPreviews={handleRetryWithPreviews}
              onRemoveJob={handleRemoveJob}
              onOpenArchive={handleOpenArchiveById}
              onDownloadArchiveById={handleDownloadArchiveById}
              onClearFinished={handleClearFinishedJobs}
              onGoDiscover={() => setActiveSection('discover')}
              onOpenSettings={() => setSettingsOpen(true)}
            />
          )}
        </main>
      </div>

      <AudioPlayer
        nowPlaying={nowPlaying}
        settings={settings}
        onPrev={handlePrevTrack}
        onNext={handleNextTrack}
        onClose={() => setNowPlaying(null)}
      />

      <SettingsModal
        open={settingsOpen}
        settings={settings}
        savedArchivesCount={archives.length}
        savedArchivesBytes={totalArchiveBytes}
        onSave={handleSaveSettings}
        onClose={() => setSettingsOpen(false)}
        onRequestClearAll={() => setConfirmClearAll(true)}
      />

      <ConfirmDialog
        open={Boolean(archiveToDelete)}
        title="Delete saved archive?"
        description={
          archiveToDelete
            ? `Remove ${archiveToDelete.artist.name} (${archiveToDelete.albumCount} album subfolders) from local browser storage. This cannot be undone.`
            : ''
        }
        confirmLabel="Delete Archive"
        onConfirm={() => void handleConfirmDeleteArchive()}
        onCancel={() => setArchiveToDelete(null)}
      />

      <ConfirmDialog
        open={confirmClearAll}
        title="Clear all saved archives?"
        description={`This will permanently delete all ${archives.length} saved ZIP archives from local storage.`}
        confirmLabel="Clear All"
        onConfirm={() => void handleConfirmClearAll()}
        onCancel={() => setConfirmClearAll(false)}
      />

      <ConfirmDialog
        open={confirmClearMix}
        title="Clear current mix?"
        description="Remove all tracks, title, and custom cover art from your current Playlist Mixer draft."
        confirmLabel="Clear Mix"
        onConfirm={handleConfirmClearMix}
        onCancel={() => setConfirmClearMix(false)}
      />

      {toast ? (
        <div
          role="status"
          aria-live="polite"
          className={`fixed right-4 z-40 flex max-w-sm items-center gap-2.5 rounded-xl border px-4 py-3 text-sm shadow-2xl transition-all ${
            nowPlaying ? 'bottom-20' : 'bottom-5'
          } ${
            toast.tone === 'error'
              ? 'border-[#EF4444]/40 bg-[#1C1416] text-[#FCA5A5]'
              : 'border-white/12 bg-[#16191E] text-[#F3F4F6]'
          }`}
        >
          {toast.tone === 'error' ? (
            <AlertCircle className="h-4 w-4 shrink-0 text-[#F87171]" />
          ) : (
            <CheckCircle2 className="h-4 w-4 shrink-0 text-[#4ADE80]" />
          )}
          <span className="min-w-0 flex-1">{toast.message}</span>
          <button
            type="button"
            onClick={() => setToast(null)}
            aria-label="Dismiss notification"
            className="rounded p-0.5 text-[#9CA3AF] hover:text-[#F3F4F6]"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      ) : null}
    </div>
  );
}
