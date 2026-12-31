import { useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowDown,
  ArrowUp,
  Check,
  Download,
  Image as ImageIcon,
  Link2,
  Loader2,
  Play,
  Plus,
  Search,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import type {
  AlbumItem,
  AppSettings,
  CoverSearchResult,
  MixerDraft,
  MixerTrack,
  SavedAlbumRecord,
  SavedArchive,
  TrackItem,
} from '../types/music';
import {
  safeReadJson,
  searchCoversDirect,
  searchTracksDirect,
} from '../utils/apiClient';
import { formatDuration, isSafeImageUrl, parseUploadedTrackName } from '../utils/archive';
import { saveMixerAudioBlob } from '../utils/storage';
import { AlbumCover } from './AlbumCover';

type PickerTab = 'songs' | 'library' | 'cover';

const SONG_SUGGESTIONS = ['Get Lucky', 'Everything In Its Right Place', 'Midnight City', 'Breathe', 'Time'];
const COVER_SUGGESTIONS = ['synthwave night', 'minimalist vinyl', 'abstract neon art', 'lo-fi sunset', 'space nebula'];

interface PlaylistMixerViewProps {
  draft: MixerDraft;
  settings: AppSettings;
  onUpdateDraft: (updater: (prev: MixerDraft) => MixerDraft) => void;
  onAddTrack: (track: MixerTrack) => void;
  onRemoveTrack: (mixKey: string) => void;
  onMoveTrack: (fromIndex: number, toIndex: number) => void;
  onRequestClearMix: () => void;
  onBuildMixedAlbum: () => void;
  savedArchives: SavedArchive[];
  onPlayPreview: (
    track: TrackItem,
    album: AlbumItem | SavedAlbumRecord,
    queue: Array<{ track: TrackItem; album: AlbumItem | SavedAlbumRecord; archiveId?: string }>,
    index: number,
    source: 'stream' | 'local-zip',
    archiveId?: string,
  ) => void;
}

export function PlaylistMixerView({
  draft,
  settings,
  onUpdateDraft,
  onAddTrack,
  onRemoveTrack,
  onMoveTrack,
  onRequestClearMix,
  onBuildMixedAlbum,
  savedArchives,
  onPlayPreview,
}: PlaylistMixerViewProps) {
  const [pickerTab, setPickerTab] = useState<PickerTab>('songs');
  const [validationError, setValidationError] = useState<string | null>(null);

  // Song search state
  const [songQuery, setSongQuery] = useState('');
  const [searchingSongs, setSearchingSongs] = useState(false);
  const [songError, setSongError] = useState<string | null>(null);
  const [songResults, setSongResults] = useState<MixerTrack[]>([]);
  const [hasSearchedSongs, setHasSearchedSongs] = useState(false);

  // Local library filter
  const [libraryFilter, setLibraryFilter] = useState('');

  // Cover search state
  const [coverQuery, setCoverQuery] = useState('');
  const [searchingCovers, setSearchingCovers] = useState(false);
  const [coverError, setCoverError] = useState<string | null>(null);
  const [coverResults, setCoverResults] = useState<CoverSearchResult[]>([]);
  const [hasSearchedCovers, setHasSearchedCovers] = useState(false);
  const [customCoverUrl, setCustomCoverUrl] = useState('');
  const [applyingUrl, setApplyingUrl] = useState(false);
  const [urlError, setUrlError] = useState<string | null>(null);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [uploadingAudio, setUploadingAudio] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const audioInputRef = useRef<HTMLInputElement>(null);

  const addedIds = useMemo(() => new Set(draft.tracks.map((t) => t.id)), [draft.tracks]);
  const totalDurationMs = useMemo(
    () => draft.tracks.reduce((sum, t) => sum + (t.durationMs || 0), 0),
    [draft.tracks],
  );
  const activeCoverPreview = draft.coverDataUrl || draft.coverUrl;

  const libraryTracks = useMemo(() => {
    const term = libraryFilter.trim().toLowerCase();
    const list: Array<{
      track: MixerTrack;
      archive: SavedArchive;
      album: SavedAlbumRecord;
    }> = [];
    for (const archive of savedArchives) {
      for (const album of archive.albums) {
        for (const track of album.tracks) {
          if (
            term &&
            !track.title.toLowerCase().includes(term) &&
            !track.artistName.toLowerCase().includes(term) &&
            !album.title.toLowerCase().includes(term)
          ) {
            continue;
          }
          list.push({
            archive,
            album,
            track: {
              ...track,
              artworkUrl: album.artworkUrl,
              originArchiveId: archive.id,
              originZipPath: track.zipPath,
              mixKey: `lib-${archive.id}-${track.id}`,
            },
          });
        }
      }
    }
    return list;
  }, [savedArchives, libraryFilter]);

  const runSongSearch = async (rawTerm: string) => {
    const term = rawTerm.trim();
    if (!term) return;
    setSearchingSongs(true);
    setSongError(null);
    setHasSearchedSongs(true);
    try {
      const params = new URLSearchParams({ q: term });
      if (settings.apiSource === 'piped') {
        params.set('mode', 'piped');
        if (settings.pipedInstanceUrl.trim()) {
          params.set('instance', settings.pipedInstanceUrl.trim());
        }
        params.set('failover', settings.pipedAutoFailover ? '1' : '0');
      } else if (settings.apiSource === 'invidious') {
        params.set('mode', 'invidious');
        if (settings.invidiousInstanceUrl.trim()) {
          params.set('instance', settings.invidiousInstanceUrl.trim());
        }
        params.set('failover', settings.invidiousAutoFailover ? '1' : '0');
      }
      const res = await fetch(`/api/search-tracks?${params.toString()}`);
      const parsed = await safeReadJson<{ tracks?: Array<TrackItem & { artworkUrl?: string }>; error?: string }>(res);
      if (!parsed.isJson) {
        const directTracks = await searchTracksDirect(term);
        setSongResults(
          directTracks.map((t) => ({
            ...t,
            mixKey: `web-${t.id}`,
          })),
        );
        return;
      }
      if (!parsed.ok || !parsed.data) {
        throw new Error(parsed.error || `Song search failed (${res.status}).`);
      }
      setSongResults(
        (parsed.data.tracks || []).map((t) => ({
          ...t,
          mixKey: `web-${t.id}`,
        })),
      );
    } catch (err) {
      setSongResults([]);
      setSongError(err instanceof Error ? err.message : 'Unable to search songs.');
    } finally {
      setSearchingSongs(false);
    }
  };

  const readAudioDurationMs = (file: File): Promise<number> =>
    new Promise((resolve) => {
      const url = URL.createObjectURL(file);
      const audio = new Audio();
      const finish = (ms: number) => {
        URL.revokeObjectURL(url);
        resolve(ms);
      };
      const timer = window.setTimeout(() => finish(0), 2500);
      audio.preload = 'metadata';
      audio.onloadedmetadata = () => {
        window.clearTimeout(timer);
        finish(Number.isFinite(audio.duration) ? Math.round(audio.duration * 1000) : 0);
      };
      audio.onerror = () => {
        window.clearTimeout(timer);
        finish(0);
      };
      audio.src = url;
    });

  const handleUploadAudioFiles = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files || []);
    e.target.value = '';
    if (files.length === 0) return;
    setUploadError(null);
    setValidationError(null);
    setUploadingAudio(true);

    try {
      for (const file of files) {
        const lowerName = file.name.toLowerCase();
        if (
          !lowerName.endsWith('.m4a') &&
          !lowerName.endsWith('.mp3') &&
          !lowerName.endsWith('.mp4') &&
          !file.type.startsWith('audio/mp4') &&
          !file.type.startsWith('audio/mpeg') &&
          !file.type.startsWith('audio/x-m4a')
        ) {
          setUploadError('Only .m4a and .mp3 files can be tagged for iTunes.');
          continue;
        }
        if (file.size > 60 * 1024 * 1024) {
          setUploadError(`"${file.name}" exceeds the 60 MB per-track limit.`);
          continue;
        }
        const parsed = parseUploadedTrackName(file.name);
        const blobId = `mix-local-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
        await saveMixerAudioBlob(blobId, file);
        const durationMs = await readAudioDurationMs(file);
        const track: MixerTrack = {
          id: blobId,
          title: parsed.title,
          artistName: parsed.artistName,
          albumId: 'local-upload',
          albumTitle: draft.title || 'Custom Mix',
          trackNumber: 1,
          discNumber: 1,
          durationMs,
          sizeBytes: file.size,
          fileExtension: parsed.fileExtension,
          isPreview: false,
          localBlobId: blobId,
          mixKey: blobId,
        };
        onAddTrack(track);
      }
    } catch (err) {
      setUploadError(err instanceof Error ? err.message : 'Failed to store uploaded audio.');
    } finally {
      setUploadingAudio(false);
    }
  };

  const runCoverSearch = async (rawTerm: string) => {
    const term = rawTerm.trim();
    if (!term) return;
    setSearchingCovers(true);
    setCoverError(null);
    setHasSearchedCovers(true);
    try {
      const res = await fetch(`/api/search-covers?q=${encodeURIComponent(term)}`);
      const parsed = await safeReadJson<{ covers?: CoverSearchResult[]; error?: string }>(res);
      if (!parsed.isJson) {
        const directCovers = await searchCoversDirect(term);
        setCoverResults(directCovers);
        return;
      }
      if (!parsed.ok || !parsed.data) {
        throw new Error(parsed.error || `Cover search failed (${res.status}).`);
      }
      setCoverResults(parsed.data.covers || []);
    } catch (err) {
      setCoverResults([]);
      setCoverError(err instanceof Error ? err.message : 'Unable to search cover art.');
    } finally {
      setSearchingCovers(false);
    }
  };

  const handleApplyCoverUrl = async () => {
    setUrlError(null);
    const check = isSafeImageUrl(customCoverUrl);
    if (!check.valid || !check.normalized) {
      setUrlError(check.error || 'Enter a valid image URL.');
      return;
    }

    setApplyingUrl(true);
    try {
      const res = await fetch(`/api/cover-proxy?url=${encodeURIComponent(check.normalized)}`);
      if (!res.ok) {
        const parsed = await safeReadJson<{ error?: string }>(res);
        if (!parsed.isJson && res.status === 404) {
          await new Promise<void>((resolve, reject) => {
            const img = new Image();
            img.onload = () => resolve();
            img.onerror = () => reject(new Error('Image URL could not be loaded.'));
            img.src = check.normalized!;
          });
        } else {
          throw new Error(parsed.error || `Image host returned HTTP ${res.status}.`);
        }
      }
      onUpdateDraft((prev) => ({
        ...prev,
        coverUrl: check.normalized!,
        coverDataUrl: undefined,
      }));
      setCustomCoverUrl('');
    } catch (err) {
      setUrlError(err instanceof Error ? err.message : 'Could not fetch cover image from URL.');
    } finally {
      setApplyingUrl(false);
    }
  };

  const handleUploadCover = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    if (!file.type.startsWith('image/')) {
      setUrlError('Please select a JPEG, PNG, or WebP image file.');
      return;
    }
    if (file.size > 5 * 1024 * 1024) {
      setUrlError('Please choose an image smaller than 5 MB.');
      return;
    }
    setUrlError(null);
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        onUpdateDraft((prev) => ({
          ...prev,
          coverDataUrl: reader.result as string,
          coverUrl: '',
        }));
      }
    };
    reader.readAsDataURL(file);
  };

  const handleBuildClick = () => {
    if (!draft.title.trim()) {
      setValidationError('Enter an album title before building the ZIP.');
      return;
    }
    if (draft.tracks.length === 0) {
      setValidationError('Add at least one song to your mixed album.');
      return;
    }
    setValidationError(null);
    onBuildMixedAlbum();
  };

  const draftQueue = draft.tracks.map((track) => {
    const syntheticAlbum: AlbumItem = {
      id: 'mixer-draft',
      title: draft.title || 'Custom Mix',
      artistId: 'mixer',
      artistName: draft.albumArtist || 'Various Artists',
      releaseDate: `${draft.year}-01-01`,
      year: draft.year,
      genre: draft.genre,
      releaseType: draft.isCompilation ? 'compilation' : 'album',
      artworkUrl: track.artworkUrl || activeCoverPreview,
      trackCount: draft.tracks.length,
      discCount: 1,
      tracks: draft.tracks,
    };
    return { track, album: syntheticAlbum, archiveId: track.originArchiveId };
  });

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4 border-b border-white/8 pb-5">
        <div>
          <h1 className="font-display text-3xl font-bold tracking-tight text-[#F3F4F6]">
            Playlist Mixer
          </h1>
          <p className="mt-1 text-sm text-[#9CA3AF]">
            Combine songs from any artists into a single custom album with internet cover art and iTunes-ready tags.
          </p>
        </div>
        <div className="font-mono text-xs tabular-nums text-[#9CA3AF]">
          {draft.tracks.length} {draft.tracks.length === 1 ? 'track' : 'tracks'}
          {totalDurationMs > 0 ? ` · ${formatDuration(totalDurationMs)}` : ''}
        </div>
      </div>

      <div className="grid gap-6 xl:grid-cols-[minmax(0,1.05fr)_minmax(0,1fr)]">
        {/* Left: Custom Album Builder */}
        <section className="flex flex-col rounded-2xl border border-white/8 bg-[#101215]">
          <div className="flex flex-col gap-5 border-b border-white/8 p-5 sm:flex-row">
            <div className="flex flex-col items-start gap-2 shrink-0">
              <button
                type="button"
                onClick={() => setPickerTab('cover')}
                className="group relative h-28 w-28 overflow-hidden rounded-xl border border-white/12 bg-[#16191E] focus-visible:outline-2 focus-visible:outline-[#D99B26]"
                aria-label="Choose album cover art"
              >
                <AlbumCover
                  src={activeCoverPreview}
                  alt={draft.title || 'Custom album cover'}
                  className="h-full w-full"
                />
                <div className="absolute inset-0 flex items-center justify-center bg-black/55 opacity-0 transition-opacity group-hover:opacity-100">
                  <span className="inline-flex items-center gap-1 text-xs font-medium text-white">
                    <ImageIcon className="h-3.5 w-3.5" />
                    Cover
                  </span>
                </div>
              </button>
              <button
                type="button"
                onClick={() => setPickerTab('cover')}
                className="text-xs font-medium text-[#D99B26] hover:text-[#E5AC3D]"
              >
                {activeCoverPreview ? 'Change cover' : 'Find cover art'}
              </button>
            </div>

            <div className="grid flex-1 grid-cols-1 gap-3 sm:grid-cols-2">
              <div className="sm:col-span-2">
                <label htmlFor="mix-album-title" className="mb-1 block text-xs font-medium text-[#9CA3AF]">
                  Album Title
                </label>
                <input
                  id="mix-album-title"
                  type="text"
                  value={draft.title}
                  onChange={(e) => {
                    setValidationError(null);
                    onUpdateDraft((p) => ({ ...p, title: e.target.value }));
                  }}
                  placeholder="e.g. Late Night Drive"
                  className="w-full rounded-lg border border-white/12 bg-[#0B0C0E] px-3 py-2 text-sm text-[#F3F4F6] placeholder-[#6B7280] focus:border-[#D99B26] focus:outline-none"
                />
              </div>

              <div>
                <label htmlFor="mix-album-artist" className="mb-1 block text-xs font-medium text-[#9CA3AF]">
                  Album Artist
                </label>
                <input
                  id="mix-album-artist"
                  type="text"
                  value={draft.albumArtist}
                  onChange={(e) => onUpdateDraft((p) => ({ ...p, albumArtist: e.target.value }))}
                  placeholder="Various Artists"
                  className="w-full rounded-lg border border-white/12 bg-[#0B0C0E] px-3 py-2 text-sm text-[#F3F4F6] placeholder-[#6B7280] focus:border-[#D99B26] focus:outline-none"
                />
              </div>

              <div className="grid grid-cols-2 gap-2.5">
                <div>
                  <label htmlFor="mix-album-year" className="mb-1 block text-xs font-medium text-[#9CA3AF]">
                    Year
                  </label>
                  <input
                    id="mix-album-year"
                    type="text"
                    maxLength={4}
                    value={draft.year}
                    onChange={(e) =>
                      onUpdateDraft((p) => ({ ...p, year: e.target.value.replace(/[^\d]/g, '') }))
                    }
                    placeholder="2026"
                    className="w-full rounded-lg border border-white/12 bg-[#0B0C0E] px-3 py-2 font-mono text-sm tabular-nums text-[#F3F4F6] placeholder-[#6B7280] focus:border-[#D99B26] focus:outline-none"
                  />
                </div>
                <div>
                  <label htmlFor="mix-album-genre" className="mb-1 block text-xs font-medium text-[#9CA3AF]">
                    Genre
                  </label>
                  <input
                    id="mix-album-genre"
                    type="text"
                    value={draft.genre}
                    onChange={(e) => onUpdateDraft((p) => ({ ...p, genre: e.target.value }))}
                    placeholder="Mix"
                    className="w-full rounded-lg border border-white/12 bg-[#0B0C0E] px-3 py-2 text-sm text-[#F3F4F6] placeholder-[#6B7280] focus:border-[#D99B26] focus:outline-none"
                  />
                </div>
              </div>

              <label className="flex cursor-pointer items-center gap-2 text-xs text-[#D1D5DB] sm:col-span-2">
                <input
                  type="checkbox"
                  checked={draft.isCompilation}
                  onChange={(e) =>
                    onUpdateDraft((p) => ({ ...p, isCompilation: e.target.checked }))
                  }
                  className="h-4 w-4 rounded border-white/20 bg-transparent accent-[#D99B26]"
                />
                <span>Compilation album (keeps mixed artists grouped together in iTunes)</span>
              </label>
            </div>
          </div>

          {/* Tracklist */}
          <div className="flex-1 p-4 sm:p-5">
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
              <p className="text-xs font-medium text-[#9CA3AF]">
                Tracklist ({draft.tracks.length})
              </p>
              <button
                type="button"
                onClick={() => audioInputRef.current?.click()}
                disabled={uploadingAudio}
                className="inline-flex whitespace-nowrap items-center gap-1.5 rounded-lg border border-white/12 bg-[#16191E] px-3 py-1.5 text-xs font-medium text-[#E5E7EB] transition-colors hover:border-[#D99B26]/60 hover:text-[#F5C563] disabled:opacity-50"
              >
                {uploadingAudio ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Upload className="h-3.5 w-3.5" />
                )}
                <span>Upload Full Tracks (.m4a / .mp3)</span>
              </button>
              <input
                ref={audioInputRef}
                type="file"
                multiple
                accept=".m4a,.mp3,.mp4,audio/mp4,audio/mpeg,audio/x-m4a"
                onChange={(e) => void handleUploadAudioFiles(e)}
                className="hidden"
              />
            </div>

            {uploadError ? (
              <p className="mb-3 text-xs text-[#F87171]">{uploadError}</p>
            ) : null}

            {draft.tracks.length === 0 ? (
              <div className="rounded-xl border border-dashed border-white/12 bg-[#0B0C0E]/50 px-6 py-12 text-center">
                <p className="text-sm font-medium text-[#E5E7EB]">No tracks in your mix yet</p>
                <p className="mt-1 text-xs text-[#6B7280]">
                  Upload your own full-length .m4a/.mp3 files above, pull tracks from your Local Library, or search songs on the right (30s previews when using the Open Music Catalog).
                </p>
              </div>
            ) : (
              <div className="divide-y divide-white/6 rounded-xl border border-white/8 bg-[#0B0C0E]/60">
                {draft.tracks.map((track, idx) => (
                  <div
                    key={track.mixKey}
                    className="flex items-center gap-3 px-3 py-2.5 transition-colors hover:bg-white/3"
                  >
                    <span className="w-6 shrink-0 text-right font-mono text-xs tabular-nums text-[#6B7280]">
                      {String(idx + 1).padStart(2, '0')}
                    </span>

                    <AlbumCover
                      src={track.artworkUrl}
                      alt={track.albumTitle}
                      className="h-10 w-10 shrink-0 rounded border border-white/10"
                    />

                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm font-medium text-[#F3F4F6]">{track.title}</p>
                      <p className="truncate text-xs text-[#9CA3AF]">
                        {track.artistName}
                        {track.localBlobId
                          ? ' · Local file'
                          : track.originArchiveId
                            ? track.isPreview
                              ? ' · Local ZIP (30s preview)'
                              : ' · Local ZIP'
                            : track.isPreview
                              ? ' · 30s preview'
                              : ''}
                      </p>
                    </div>

                    <span className="hidden shrink-0 font-mono text-xs tabular-nums text-[#6B7280] sm:inline">
                      {formatDuration(track.durationMs)}
                    </span>

                    <div className="flex shrink-0 items-center gap-0.5">
                      <button
                        type="button"
                        onClick={() =>
                          onPlayPreview(
                            track,
                            draftQueue[idx].album,
                            draftQueue,
                            idx,
                            track.originArchiveId ? 'local-zip' : 'stream',
                            track.originArchiveId,
                          )
                        }
                        aria-label={`Play ${track.title}`}
                        className="rounded p-1.5 text-[#9CA3AF] hover:bg-white/5 hover:text-[#D99B26]"
                      >
                        <Play className="h-3.5 w-3.5 fill-current" />
                      </button>
                      <button
                        type="button"
                        onClick={() => onMoveTrack(idx, idx - 1)}
                        disabled={idx === 0}
                        aria-label={`Move ${track.title} up`}
                        className="rounded p-1.5 text-[#9CA3AF] hover:bg-white/5 hover:text-[#F3F4F6] disabled:opacity-25"
                      >
                        <ArrowUp className="h-3.5 w-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => onMoveTrack(idx, idx + 1)}
                        disabled={idx === draft.tracks.length - 1}
                        aria-label={`Move ${track.title} down`}
                        className="rounded p-1.5 text-[#9CA3AF] hover:bg-white/5 hover:text-[#F3F4F6] disabled:opacity-25"
                      >
                        <ArrowDown className="h-3.5 w-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => onRemoveTrack(track.mixKey)}
                        aria-label={`Remove ${track.title} from mix`}
                        className="rounded p-1.5 text-[#9CA3AF] hover:bg-white/5 hover:text-[#F87171]"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          {validationError ? (
            <div className="mx-5 mb-3 flex items-center gap-2 rounded-lg border border-[#EF4444]/35 bg-[#1C1416] px-3.5 py-2.5 text-xs text-[#FCA5A5]">
              <AlertCircle className="h-4 w-4 shrink-0 text-[#F87171]" />
              <span>{validationError}</span>
            </div>
          ) : null}

          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-white/8 px-5 py-4">
            <button
              type="button"
              onClick={onRequestClearMix}
              disabled={draft.tracks.length === 0 && !draft.title && !activeCoverPreview}
              className="whitespace-nowrap rounded-lg border border-white/10 px-4 py-2 text-sm font-medium text-[#E5E7EB] transition-colors hover:bg-white/5 disabled:opacity-35"
            >
              Clear Mix
            </button>

            <button
              type="button"
              onClick={handleBuildClick}
              className="inline-flex whitespace-nowrap items-center gap-2 rounded-lg bg-[#D99B26] px-5 py-2.5 text-sm font-semibold text-[#0B0C0E] transition-colors hover:bg-[#E5AC3D] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#D99B26]"
            >
              <Download className="h-4 w-4" />
              <span>Build Album ZIP</span>
            </button>
          </div>
        </section>

        {/* Right: Song & Cover Picker */}
        <section className="flex flex-col rounded-2xl border border-white/8 bg-[#101215]">
          <div className="border-b border-white/8 p-4">
            <div
              className="grid grid-cols-3 gap-1 rounded-lg border border-white/8 bg-[#0B0C0E] p-1"
              role="tablist"
              aria-label="Picker source"
            >
              {[
                { id: 'songs' as const, label: 'Search Songs' },
                { id: 'library' as const, label: 'Saved Library' },
                { id: 'cover' as const, label: 'Find Cover' },
              ].map((tab) => {
                const active = pickerTab === tab.id;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    role="tab"
                    aria-selected={active}
                    onClick={() => setPickerTab(tab.id)}
                    className={`whitespace-nowrap rounded-md px-2 py-2 text-xs font-medium transition-colors ${
                      active
                        ? 'bg-[#1D2128] text-[#F3F4F6]'
                        : 'text-[#9CA3AF] hover:text-[#E5E7EB]'
                    }`}
                  >
                    {tab.label}
                  </button>
                );
              })}
            </div>
          </div>

          <div className="flex-1 p-4 sm:p-5">
            {pickerTab === 'songs' ? (
              <div className="space-y-4">
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    void runSongSearch(songQuery);
                  }}
                  className="flex gap-2"
                >
                  <div className="relative flex-1">
                    <Search className="pointer-events-none absolute left-3 top-1/2 z-10 h-4 w-4 -translate-y-1/2 text-[#6B7280]" />
                    <input
                      type="text"
                      value={songQuery}
                      onChange={(e) => setSongQuery(e.target.value)}
                      placeholder="Search any song or artist..."
                      aria-label="Search songs to add"
                      className="w-full rounded-lg border border-white/12 bg-[#0B0C0E] py-2 pl-9 pr-3 text-sm text-[#F3F4F6] placeholder-[#6B7280] focus:border-[#D99B26] focus:outline-none"
                    />
                  </div>
                  <button
                    type="submit"
                    disabled={searchingSongs || !songQuery.trim()}
                    className="whitespace-nowrap rounded-lg bg-[#D99B26] px-4 py-2 text-sm font-semibold text-[#0B0C0E] hover:bg-[#E5AC3D] disabled:opacity-45"
                  >
                    {searchingSongs ? 'Searching...' : 'Search'}
                  </button>
                </form>

                <div className="flex flex-wrap gap-1.5">
                  {SONG_SUGGESTIONS.map((name) => (
                    <button
                      key={name}
                      type="button"
                      onClick={() => {
                        setSongQuery(name);
                        void runSongSearch(name);
                      }}
                      className="rounded-md border border-white/10 bg-[#0B0C0E] px-2.5 py-1 text-xs text-[#D1D5DB] hover:border-[#D99B26]/55 hover:text-[#F5C563]"
                    >
                      {name}
                    </button>
                  ))}
                </div>

                {settings.apiSource === 'piped' ? (
                  <p className="text-[11px] leading-relaxed text-[#9CA3AF]">
                    Searching <span className="text-[#4ADE80]">full-length tracks via Piped API</span>. Added songs stream and download in full (preferring M4A for iTunes metadata &amp; cover art).
                  </p>
                ) : settings.apiSource === 'open-catalog' ? (
                  <p className="text-[11px] leading-relaxed text-[#9CA3AF]">
                    Search results from the Open Music Catalog are <span className="text-[#D99B26]">30-second previews</span>. Switch to <strong className="font-medium text-[#E5E7EB]">Piped Full Audio</strong> in Settings or use <strong className="font-medium text-[#E5E7EB]">Upload Full Tracks</strong>.
                  </p>
                ) : null}

                {songError ? (
                  <p className="text-xs text-[#F87171]">{songError}</p>
                ) : null}

                {searchingSongs ? (
                  <div className="space-y-2">
                    {Array.from({ length: 5 }).map((_, i) => (
                      <div key={i} className="h-14 animate-pulse rounded-lg bg-[#16191E]" />
                    ))}
                  </div>
                ) : songResults.length > 0 ? (
                  <div className="max-h-[460px] divide-y divide-white/6 overflow-y-auto rounded-xl border border-white/8 bg-[#0B0C0E]/50">
                    {songResults.map((track, idx) => {
                      const added = addedIds.has(track.id);
                      const previewAlbum: AlbumItem = {
                        id: track.albumId,
                        title: track.albumTitle,
                        artistId: track.artistName,
                        artistName: track.artistName,
                        releaseDate: '',
                        year: '',
                        genre: '',
                        releaseType: 'single',
                        artworkUrl: track.artworkUrl || '',
                        trackCount: 1,
                        discCount: 1,
                        tracks: [track],
                      };
                      return (
                        <div
                          key={track.mixKey}
                          className="flex items-center gap-3 px-3 py-2.5 transition-colors hover:bg-white/3"
                        >
                          <AlbumCover
                            src={track.artworkUrl}
                            alt={track.albumTitle}
                            className="h-10 w-10 shrink-0 rounded border border-white/10"
                          />
                          <div className="min-w-0 flex-1">
                            <p className="truncate text-sm font-medium text-[#F3F4F6]">{track.title}</p>
                            <p className="truncate text-xs text-[#9CA3AF]">
                              {track.artistName} · {track.albumTitle}
                            </p>
                          </div>
                          <button
                            type="button"
                            onClick={() =>
                              onPlayPreview(
                                track,
                                previewAlbum,
                                [{ track, album: previewAlbum }],
                                0,
                                'stream',
                              )
                            }
                            aria-label={`Preview ${track.title}`}
                            className="rounded p-1.5 text-[#9CA3AF] hover:bg-white/5 hover:text-[#D99B26]"
                          >
                            <Play className="h-3.5 w-3.5 fill-current" />
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setValidationError(null);
                              onAddTrack({
                                ...track,
                                mixKey: `web-${track.id}-${Date.now()}-${idx}`,
                              });
                            }}
                            disabled={added}
                            className={`inline-flex whitespace-nowrap items-center gap-1 rounded-lg px-2.5 py-1.5 text-xs font-medium transition-colors ${
                              added
                                ? 'bg-[#22C55E]/15 text-[#4ADE80]'
                                : 'border border-white/12 text-[#E5E7EB] hover:border-[#D99B26]/60 hover:text-[#F5C563]'
                            }`}
                          >
                            {added ? (
                              <>
                                <Check className="h-3.5 w-3.5" />
                                <span>Added</span>
                              </>
                            ) : (
                              <>
                                <Plus className="h-3.5 w-3.5" />
                                <span>Add</span>
                              </>
                            )}
                          </button>
                        </div>
                      );
                    })}
                  </div>
                ) : hasSearchedSongs && !songError ? (
                  <p className="py-8 text-center text-xs text-[#9CA3AF]">
                    No songs matched &ldquo;{songQuery}&rdquo;.
                  </p>
                ) : (
                  <p className="py-8 text-center text-xs text-[#6B7280]">
                    Search by song title or artist name to pull tracks from multiple artists into your album.
                  </p>
                )}
              </div>
            ) : pickerTab === 'library' ? (
              <div className="space-y-4">
                <div className="relative">
                  <Search className="pointer-events-none absolute left-3 top-1/2 z-10 h-4 w-4 -translate-y-1/2 text-[#6B7280]" />
                  <input
                    type="text"
                    value={libraryFilter}
                    onChange={(e) => setLibraryFilter(e.target.value)}
                    placeholder="Filter tracks in saved archives..."
                    aria-label="Filter saved library tracks"
                    className="w-full rounded-lg border border-white/12 bg-[#0B0C0E] py-2 pl-9 pr-3 text-sm text-[#F3F4F6] placeholder-[#6B7280] focus:border-[#D99B26] focus:outline-none"
                  />
                </div>

                {libraryTracks.length === 0 ? (
                  <p className="py-10 text-center text-xs text-[#9CA3AF]">
                    {savedArchives.length === 0
                      ? 'Your Local Library is empty. Save an artist archive first or use Search Songs.'
                      : 'No saved tracks match your filter.'}
                  </p>
                ) : (
                  <div className="max-h-[460px] divide-y divide-white/6 overflow-y-auto rounded-xl border border-white/8 bg-[#0B0C0E]/50">
                    {libraryTracks.map(({ track, album, archive }) => {
                      const added = addedIds.has(track.id);
                      return (
                        <div
                          key={track.mixKey}
                          className="flex items-center gap-3 px-3 py-2.5 transition-colors hover:bg-white/3"
                        >
                          <AlbumCover
                            src={album.artworkUrl}
                            alt={album.title}
                            className="h-10 w-10 shrink-0 rounded border border-white/10"
                          />
                          <div className="min-w-0 flex-1">
                            <p className="truncate text-sm font-medium text-[#F3F4F6]">{track.title}</p>
                            <p className="truncate text-xs text-[#9CA3AF]">
                              {track.artistName} · {album.title}
                            </p>
                          </div>
                          <button
                            type="button"
                            onClick={() =>
                              onPlayPreview(
                                track,
                                album,
                                [{ track, album, archiveId: archive.id }],
                                0,
                                'local-zip',
                                archive.id,
                              )
                            }
                            aria-label={`Play ${track.title} from local library`}
                            className="rounded p-1.5 text-[#9CA3AF] hover:bg-white/5 hover:text-[#D99B26]"
                          >
                            <Play className="h-3.5 w-3.5 fill-current" />
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setValidationError(null);
                              onAddTrack(track);
                            }}
                            disabled={added}
                            className={`inline-flex whitespace-nowrap items-center gap-1 rounded-lg px-2.5 py-1.5 text-xs font-medium transition-colors ${
                              added
                                ? 'bg-[#22C55E]/15 text-[#4ADE80]'
                                : 'border border-white/12 text-[#E5E7EB] hover:border-[#D99B26]/60 hover:text-[#F5C563]'
                            }`}
                          >
                            {added ? (
                              <>
                                <Check className="h-3.5 w-3.5" />
                                <span>Added</span>
                              </>
                            ) : (
                              <>
                                <Plus className="h-3.5 w-3.5" />
                                <span>Add</span>
                              </>
                            )}
                          </button>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            ) : (
              <div className="space-y-5">
                {/* Search covers from internet */}
                <div className="space-y-3">
                  <form
                    onSubmit={(e) => {
                      e.preventDefault();
                      void runCoverSearch(coverQuery);
                    }}
                    className="flex gap-2"
                  >
                    <div className="relative flex-1">
                      <Search className="pointer-events-none absolute left-3 top-1/2 z-10 h-4 w-4 -translate-y-1/2 text-[#6B7280]" />
                      <input
                        type="text"
                        value={coverQuery}
                        onChange={(e) => setCoverQuery(e.target.value)}
                        placeholder="Search album covers online..."
                        aria-label="Search internet cover art"
                        className="w-full rounded-lg border border-white/12 bg-[#0B0C0E] py-2 pl-9 pr-3 text-sm text-[#F3F4F6] placeholder-[#6B7280] focus:border-[#D99B26] focus:outline-none"
                      />
                    </div>
                    <button
                      type="submit"
                      disabled={searchingCovers || !coverQuery.trim()}
                      className="whitespace-nowrap rounded-lg bg-[#D99B26] px-4 py-2 text-sm font-semibold text-[#0B0C0E] hover:bg-[#E5AC3D] disabled:opacity-45"
                    >
                      {searchingCovers ? 'Finding...' : 'Search'}
                    </button>
                  </form>

                  <div className="flex flex-wrap gap-1.5">
                    {COVER_SUGGESTIONS.map((term) => (
                      <button
                        key={term}
                        type="button"
                        onClick={() => {
                          setCoverQuery(term);
                          void runCoverSearch(term);
                        }}
                        className="rounded-md border border-white/10 bg-[#0B0C0E] px-2.5 py-1 text-xs text-[#D1D5DB] hover:border-[#D99B26]/55 hover:text-[#F5C563]"
                      >
                        {term}
                      </button>
                    ))}
                  </div>
                </div>

                {/* Custom image URL or upload */}
                <div className="space-y-2 border-y border-white/8 py-4">
                  <div className="flex flex-col gap-2 sm:flex-row">
                    <div className="relative flex-1">
                      <Link2 className="pointer-events-none absolute left-3 top-1/2 z-10 h-4 w-4 -translate-y-1/2 text-[#6B7280]" />
                      <input
                        type="url"
                        value={customCoverUrl}
                        onChange={(e) => {
                          setCustomCoverUrl(e.target.value);
                          setUrlError(null);
                        }}
                        placeholder="Paste direct image URL (https://...)"
                        aria-label="Paste custom cover image URL"
                        className="w-full rounded-lg border border-white/12 bg-[#0B0C0E] py-2 pl-9 pr-3 text-xs text-[#F3F4F6] placeholder-[#6B7280] focus:border-[#D99B26] focus:outline-none"
                      />
                    </div>
                    <button
                      type="button"
                      onClick={() => void handleApplyCoverUrl()}
                      disabled={applyingUrl || !customCoverUrl.trim()}
                      className="inline-flex h-9 whitespace-nowrap items-center justify-center gap-1.5 rounded-lg border border-white/12 bg-[#16191E] px-3 text-xs font-medium text-[#E5E7EB] hover:bg-white/8 disabled:opacity-45"
                    >
                      {applyingUrl ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : null}
                      <span>Apply URL</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => fileInputRef.current?.click()}
                      className="inline-flex h-9 whitespace-nowrap items-center justify-center gap-1.5 rounded-lg border border-white/12 bg-[#16191E] px-3 text-xs font-medium text-[#E5E7EB] hover:bg-white/8"
                    >
                      <Upload className="h-3.5 w-3.5" />
                      <span>Upload</span>
                    </button>
                    <input
                      ref={fileInputRef}
                      type="file"
                      accept="image/jpeg,image/png,image/webp"
                      onChange={handleUploadCover}
                      className="hidden"
                    />
                  </div>
                  {urlError ? <p className="text-xs text-[#F87171]">{urlError}</p> : null}
                  {activeCoverPreview ? (
                    <div className="flex items-center justify-between pt-1 text-xs text-[#9CA3AF]">
                      <span className="truncate">Custom cover selected</span>
                      <button
                        type="button"
                        onClick={() =>
                          onUpdateDraft((p) => ({ ...p, coverUrl: '', coverDataUrl: undefined }))
                        }
                        className="inline-flex items-center gap-1 text-[#9CA3AF] hover:text-[#F3F4F6]"
                      >
                        <X className="h-3.5 w-3.5" />
                        Remove cover
                      </button>
                    </div>
                  ) : null}
                </div>

                {coverError ? <p className="text-xs text-[#F87171]">{coverError}</p> : null}

                {searchingCovers ? (
                  <div className="grid grid-cols-3 gap-3 sm:grid-cols-4">
                    {Array.from({ length: 8 }).map((_, i) => (
                      <div key={i} className="aspect-square animate-pulse rounded-lg bg-[#16191E]" />
                    ))}
                  </div>
                ) : coverResults.length > 0 ? (
                  <div className="grid max-h-[340px] grid-cols-3 gap-3 overflow-y-auto pr-1 sm:grid-cols-4">
                    {coverResults.map((cover) => {
                      const selected = draft.coverUrl === cover.url && !draft.coverDataUrl;
                      return (
                        <button
                          key={cover.id}
                          type="button"
                          onClick={() =>
                            onUpdateDraft((prev) => ({
                              ...prev,
                              coverUrl: cover.url,
                              coverDataUrl: undefined,
                            }))
                          }
                          title={`${cover.title} — ${cover.subtitle}`}
                          className={`group relative aspect-square overflow-hidden rounded-lg border transition-all focus-visible:outline-2 focus-visible:outline-[#D99B26] ${
                            selected
                              ? 'border-[#D99B26] ring-2 ring-[#D99B26]/50'
                              : 'border-white/10 hover:border-white/30'
                          }`}
                        >
                          <AlbumCover
                            src={cover.thumbnailUrl}
                            alt={cover.title}
                            className="h-full w-full"
                          />
                          <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/85 via-black/45 to-transparent p-2 text-left opacity-0 transition-opacity group-hover:opacity-100">
                            <p className="truncate text-[10px] font-medium text-white">
                              {cover.title}
                            </p>
                          </div>
                          {selected ? (
                            <span className="absolute right-1.5 top-1.5 flex h-5 w-5 items-center justify-center rounded-full bg-[#D99B26] text-[#0B0C0E]">
                              <Check className="h-3.5 w-3.5 stroke-[3]" />
                            </span>
                          ) : null}
                        </button>
                      );
                    })}
                  </div>
                ) : hasSearchedCovers && !coverError ? (
                  <p className="py-6 text-center text-xs text-[#9CA3AF]">
                    No covers found for &ldquo;{coverQuery}&rdquo;. Try another phrase or paste a direct image URL.
                  </p>
                ) : (
                  <p className="py-6 text-center text-xs text-[#6B7280]">
                    Search square album artwork online, paste any public image URL, or upload an image from your device.
                  </p>
                )}
              </div>
            )}
          </div>
        </section>
      </div>
    </div>
  );
}
