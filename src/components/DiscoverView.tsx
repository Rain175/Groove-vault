import { useMemo, useState } from 'react';
import {
  AlertCircle,
  ArrowLeft,
  Check,
  ChevronDown,
  ChevronUp,
  Download,
  FolderTree,
  ListPlus,
  Play,
  Search,
  Square,
  CheckSquare,
} from 'lucide-react';
import type {
  AlbumItem,
  AppSettings,
  ArtistSummary,
  DiscographyData,
  MixerTrack,
  ReleaseType,
  TrackItem,
} from '../types/music';
import { buildArchiveFolderTree, formatDuration } from '../utils/archive';
import { AlbumCover } from './AlbumCover';
import { FolderTreePreview } from './FolderTreePreview';

const HERO_IMAGE = '/src/assets/images/hero_vinyl_archive_1798712856589.jpg';

const SUGGESTED_ARTISTS = [
  'Daft Punk',
  'Radiohead',
  'Pink Floyd',
  'Khruangbin',
  'Miles Davis',
];

function formatReleaseTypeLabel(type: ReleaseType): string {
  switch (type) {
    case 'ep':
      return 'EP';
    case 'single':
      return 'Single';
    case 'compilation':
      return 'Compilation';
    default:
      return 'Album';
  }
}

interface DiscoverViewProps {
  query: string;
  onQueryChange: (val: string) => void;
  onSearch: (term: string) => void;
  searching: boolean;
  searchError: string | null;
  searchResults: ArtistSummary[];
  hasSearched: boolean;
  selectedDiscography: DiscographyData | null;
  loadingDiscography: boolean;
  discographyError: string | null;
  onSelectArtist: (artist: ArtistSummary) => void;
  onClearDiscography: () => void;
  onStartDownload: (artist: ArtistSummary, albums: AlbumItem[], sourceLabel: string) => void;
  onAddTrackToMix: (track: MixerTrack) => void;
  onPlayTrack: (track: TrackItem, album: AlbumItem, queue: Array<{ track: TrackItem; album: AlbumItem }>, index: number) => void;
  onOpenSettings: () => void;
  settings: AppSettings;
  activeSourceLabel: string;
}

type ReleaseFilter = 'all' | ReleaseType;

export function DiscoverView({
  query,
  onQueryChange,
  onSearch,
  searching,
  searchError,
  searchResults,
  hasSearched,
  selectedDiscography,
  loadingDiscography,
  discographyError,
  onSelectArtist,
  onClearDiscography,
  onStartDownload,
  onAddTrackToMix,
  onPlayTrack,
  onOpenSettings,
  settings,
  activeSourceLabel,
}: DiscoverViewProps) {
  const [releaseFilter, setReleaseFilter] = useState<ReleaseFilter>('all');
  const [albumQuery, setAlbumQuery] = useState('');
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [selectionSyncedFor, setSelectionSyncedFor] = useState<string>('');
  const [expandedAlbumId, setExpandedAlbumId] = useState<string | null>(null);
  const [showFolderPreview, setShowFolderPreview] = useState(false);

  // Sync default selection to all albums whenever a new discography loads
  if (selectedDiscography && selectionSyncedFor !== selectedDiscography.fetchedAt) {
    setSelectionSyncedFor(selectedDiscography.fetchedAt);
    setSelectedIds(new Set(selectedDiscography.albums.map((a) => a.id)));
    setReleaseFilter('all');
    setAlbumQuery('');
    setExpandedAlbumId(selectedDiscography.albums[0]?.id || null);
    setShowFolderPreview(false);
  }

  const filteredAlbums = useMemo(() => {
    if (!selectedDiscography) return [];
    const term = albumQuery.trim().toLowerCase();
    return selectedDiscography.albums.filter((album) => {
      if (releaseFilter !== 'all' && album.releaseType !== releaseFilter) return false;
      if (term && !album.title.toLowerCase().includes(term) && !album.year.includes(term)) {
        return false;
      }
      return true;
    });
  }, [selectedDiscography, releaseFilter, albumQuery]);

  const counts = useMemo(() => {
    const base = { all: 0, album: 0, ep: 0, single: 0, compilation: 0 };
    if (!selectedDiscography) return base;
    base.all = selectedDiscography.albums.length;
    for (const album of selectedDiscography.albums) {
      base[album.releaseType] += 1;
    }
    return base;
  }, [selectedDiscography]);

  const selectedAlbumsList = useMemo(() => {
    if (!selectedDiscography) return [];
    return selectedDiscography.albums.filter((a) => selectedIds.has(a.id));
  }, [selectedDiscography, selectedIds]);

  const totalSelectedTracks = useMemo(
    () => selectedAlbumsList.reduce((acc, a) => acc + a.tracks.length, 0),
    [selectedAlbumsList],
  );

  const folderTree = useMemo(() => {
    if (!selectedDiscography || selectedAlbumsList.length === 0) return null;
    return buildArchiveFolderTree(
      selectedDiscography.artist.name,
      selectedAlbumsList,
      settings.folderTemplate,
      {
        includeArtwork: settings.includeArtwork,
        includeMetadataJson: settings.includeMetadataJson,
        includeM3uPlaylist: settings.includeM3uPlaylist,
      },
    );
  }, [selectedDiscography, selectedAlbumsList, settings]);

  const toggleAlbumSelection = (id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const selectAllVisible = () => {
    setSelectedIds(new Set(filteredAlbums.map((a) => a.id)));
  };

  const selectFullAlbumsOnly = () => {
    if (!selectedDiscography) return;
    setSelectedIds(
      new Set(selectedDiscography.albums.filter((a) => a.releaseType === 'album').map((a) => a.id)),
    );
  };

  const clearSelection = () => setSelectedIds(new Set());

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    onSearch(query);
  };

  if (loadingDiscography) {
    return (
      <div className="space-y-6">
        <div className="flex flex-col gap-5 sm:flex-row sm:items-end">
          <div className="h-32 w-32 animate-pulse rounded-xl bg-[#16191E]" />
          <div className="space-y-3">
            <div className="h-8 w-64 animate-pulse rounded bg-[#16191E]" />
            <div className="h-4 w-48 animate-pulse rounded bg-[#16191E]" />
          </div>
        </div>
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {Array.from({ length: 6 }).map((_, i) => (
            <div key={i} className="h-24 animate-pulse rounded-xl border border-white/6 bg-[#16191E]" />
          ))}
        </div>
      </div>
    );
  }

  if (discographyError) {
    return (
      <div className="rounded-xl border border-[#EF4444]/30 bg-[#16191E] p-8">
        <div className="flex items-start gap-3">
          <AlertCircle className="mt-0.5 h-5 w-5 shrink-0 text-[#F87171]" />
          <div>
            <h2 className="text-lg font-semibold text-[#F3F4F6]">Could not load discography</h2>
            <p className="mt-1 text-sm text-[#9CA3AF]">{discographyError}</p>
            <div className="mt-5 flex flex-wrap gap-3">
              <button
                type="button"
                onClick={onClearDiscography}
                className="inline-flex items-center gap-2 rounded-lg border border-white/10 px-4 py-2 text-sm font-medium text-[#E5E7EB] hover:bg-white/5"
              >
                <ArrowLeft className="h-4 w-4" />
                Back to Search
              </button>
              <button
                type="button"
                onClick={onOpenSettings}
                className="rounded-lg bg-[#D99B26] px-4 py-2 text-sm font-semibold text-[#0B0C0E] hover:bg-[#E5AC3D]"
              >
                Check API Source
              </button>
            </div>
          </div>
        </div>
      </div>
    );
  }

  if (selectedDiscography) {
    const artist = selectedDiscography.artist;
    const totalTracks = selectedDiscography.albums.reduce((s, a) => s + a.tracks.length, 0);

    const allTabs: Array<{ id: ReleaseFilter; label: string; count: number }> = [
      { id: 'all', label: 'All', count: counts.all },
      { id: 'album', label: 'Albums', count: counts.album },
      { id: 'ep', label: 'EPs', count: counts.ep },
      { id: 'single', label: 'Singles', count: counts.single },
      { id: 'compilation', label: 'Compilations', count: counts.compilation },
    ];
    const filterTabs = allTabs.filter((tab) => tab.id === 'all' || tab.count > 0);

    return (
      <div className="space-y-8">
        <section className="flex flex-col justify-between gap-6 border-b border-white/8 pb-8 lg:flex-row lg:items-end">
          <div className="flex flex-col gap-5 sm:flex-row sm:items-end">
            <AlbumCover
              src={artist.artworkUrl}
              alt={artist.name}
              className="h-28 w-28 shrink-0 rounded-xl border border-white/10 sm:h-32 sm:w-32"
            />
            <div className="min-w-0">
              <button
                type="button"
                onClick={onClearDiscography}
                className="mb-2 inline-flex items-center gap-1.5 text-xs font-medium text-[#9CA3AF] transition-colors hover:text-[#F3F4F6]"
              >
                <ArrowLeft className="h-3.5 w-3.5" />
                Back to Search
              </button>
              <h1 className="font-display text-3xl font-bold tracking-tight text-[#F3F4F6] sm:text-4xl">
                {artist.name}
              </h1>
              <p className="mt-2 flex flex-wrap items-center gap-x-2 gap-y-1 text-sm text-[#9CA3AF]">
                <span>{artist.genre}</span>
                <span aria-hidden="true">·</span>
                <span className="tabular-nums">{selectedDiscography.albums.length} releases</span>
                <span aria-hidden="true">·</span>
                <span className="tabular-nums">{totalTracks} tracks</span>
                <span aria-hidden="true">·</span>
                <span>{selectedDiscography.sourceLabel}</span>
                {selectedDiscography.sourceLabel === 'Open Music Catalog' ? (
                  <>
                    <span aria-hidden="true">·</span>
                    <span className="text-[#D99B26]">30s previews</span>
                  </>
                ) : settings.apiSource === 'piped' ? (
                  <>
                    <span aria-hidden="true">·</span>
                    <span className={settings.pipedFallbackToPreview ? 'text-[#D99B26]' : 'text-[#4ADE80]'}>
                      {settings.pipedFallbackToPreview
                        ? 'Piped full audio (30s fallback if offline)'
                        : 'Full songs via Piped'}
                    </span>
                  </>
                ) : settings.apiSource === 'invidious' ? (
                  <>
                    <span aria-hidden="true">·</span>
                    <span className={settings.invidiousFallbackToPreview ? 'text-[#D99B26]' : 'text-[#4ADE80]'}>
                      {settings.invidiousFallbackToPreview
                        ? 'Invidious full audio (30s fallback if offline)'
                        : 'Full songs via Invidious'}
                    </span>
                  </>
                ) : null}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <button
              type="button"
              onClick={() => setShowFolderPreview((prev) => !prev)}
              disabled={selectedAlbumsList.length === 0}
              aria-expanded={showFolderPreview}
              className="inline-flex whitespace-nowrap shrink-0 items-center gap-2 rounded-lg border border-white/10 bg-[#16191E] px-4 py-2.5 text-sm font-medium text-[#E5E7EB] transition-colors hover:bg-[#1D2128] disabled:opacity-45 focus-visible:outline-2 focus-visible:outline-[#D99B26]"
            >
              <FolderTree className="h-4 w-4 text-[#9CA3AF]" />
              <span>Preview Folders</span>
            </button>

            <button
              type="button"
              onClick={() =>
                onStartDownload(artist, selectedAlbumsList, selectedDiscography.sourceLabel)
              }
              disabled={selectedAlbumsList.length === 0}
              className="inline-flex whitespace-nowrap shrink-0 items-center gap-2 rounded-lg bg-[#D99B26] px-5 py-2.5 text-sm font-semibold text-[#0B0C0E] transition-colors hover:bg-[#E5AC3D] disabled:cursor-not-allowed disabled:opacity-45 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#D99B26]"
            >
              <Download className="h-4 w-4" />
              <span>
                Download ZIP ({selectedAlbumsList.length})
              </span>
            </button>
          </div>
        </section>

        {showFolderPreview && folderTree ? (
          <section className="space-y-3">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <h2 className="text-base font-semibold text-[#F3F4F6]">Archive Subfolder Structure</h2>
              <p className="text-xs text-[#9CA3AF] tabular-nums">
                {selectedAlbumsList.length} subfolders · {totalSelectedTracks} tracks
              </p>
            </div>
            <FolderTreePreview root={folderTree} />
          </section>
        ) : null}

        <section className="space-y-5">
          <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
            <div
              className="flex flex-wrap items-center gap-1 rounded-lg bg-[#101215] p-1 border border-white/8"
              role="tablist"
              aria-label="Filter releases by type"
            >
              {filterTabs.map((tab) => {
                const active = releaseFilter === tab.id;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    role="tab"
                    aria-selected={active}
                    onClick={() => setReleaseFilter(tab.id)}
                    className={`whitespace-nowrap shrink-0 rounded-md px-3 py-1.5 text-xs font-medium transition-colors focus-visible:outline-2 focus-visible:outline-[#D99B26] ${
                      active
                        ? 'bg-[#1D2128] text-[#F3F4F6]'
                        : 'text-[#9CA3AF] hover:text-[#E5E7EB]'
                    }`}
                  >
                    {tab.label} <span className="ml-1 font-mono tabular-nums text-[#6B7280]">{tab.count}</span>
                  </button>
                );
              })}
            </div>

            <div className="flex flex-wrap items-center gap-3">
              <div className="relative flex-1 sm:w-56 sm:flex-initial">
                <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#6B7280]" />
                <input
                  type="text"
                  value={albumQuery}
                  onChange={(e) => setAlbumQuery(e.target.value)}
                  placeholder="Filter releases..."
                  aria-label="Filter releases"
                  className="w-full rounded-lg border border-white/10 bg-[#101215] py-1.5 pl-8 pr-3 text-sm text-[#F3F4F6] placeholder-[#6B7280] focus:border-[#D99B26] focus:outline-none"
                />
              </div>

              <div className="flex items-center gap-2 text-xs">
                <button
                  type="button"
                  onClick={selectAllVisible}
                  className="whitespace-nowrap font-medium text-[#9CA3AF] transition-colors hover:text-[#F3F4F6]"
                >
                  Select all
                </button>
                <span aria-hidden="true" className="text-[#4B5563]">·</span>
                {counts.album > 0 ? (
                  <>
                    <button
                      type="button"
                      onClick={selectFullAlbumsOnly}
                      className="whitespace-nowrap font-medium text-[#9CA3AF] transition-colors hover:text-[#F3F4F6]"
                    >
                      Albums only
                    </button>
                    <span aria-hidden="true" className="text-[#4B5563]">·</span>
                  </>
                ) : null}
                <button
                  type="button"
                  onClick={clearSelection}
                  className="whitespace-nowrap font-medium text-[#9CA3AF] transition-colors hover:text-[#F3F4F6]"
                >
                  Clear
                </button>
              </div>
            </div>
          </div>

          {filteredAlbums.length === 0 ? (
            <div className="rounded-xl border border-white/8 bg-[#101215] px-6 py-12 text-center">
              <p className="text-sm text-[#9CA3AF]">No releases match the current filter.</p>
            </div>
          ) : (
            <div className="divide-y divide-white/8 rounded-xl border border-white/8 bg-[#101215]">
              {filteredAlbums.map((album) => {
                const selected = selectedIds.has(album.id);
                const expanded = expandedAlbumId === album.id;
                const albumQueue = album.tracks.map((track) => ({ track, album }));

                return (
                  <div key={album.id} className="transition-colors hover:bg-[#16191E]/60">
                    <div className="flex items-center gap-3 px-4 py-3 sm:gap-4 sm:px-5">
                      <button
                        type="button"
                        onClick={() => toggleAlbumSelection(album.id)}
                        aria-label={`${selected ? 'Deselect' : 'Select'} ${album.title}`}
                        aria-pressed={selected}
                        className="shrink-0 rounded p-1 text-[#9CA3AF] transition-colors hover:text-[#F3F4F6] focus-visible:outline-2 focus-visible:outline-[#D99B26]"
                      >
                        {selected ? (
                          <CheckSquare className="h-5 w-5 text-[#D99B26]" />
                        ) : (
                          <Square className="h-5 w-5 text-[#4B5563]" />
                        )}
                      </button>

                      <AlbumCover
                        src={album.artworkUrl}
                        alt={album.title}
                        className="h-14 w-14 shrink-0 rounded-md border border-white/10"
                      />

                      <div className="min-w-0 flex-1">
                        <h3 className="truncate text-sm font-semibold text-[#F3F4F6] sm:text-base">
                          {album.title}
                        </h3>
                        <p className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-[#9CA3AF]">
                          <span className="font-mono tabular-nums">{album.year}</span>
                          <span aria-hidden="true">·</span>
                          <span>{formatReleaseTypeLabel(album.releaseType)}</span>
                          <span aria-hidden="true">·</span>
                          <span className="tabular-nums">
                            {album.tracks.length} {album.tracks.length === 1 ? 'track' : 'tracks'}
                          </span>
                          {album.genre ? (
                            <>
                              <span aria-hidden="true" className="hidden sm:inline">·</span>
                              <span className="hidden sm:inline">{album.genre}</span>
                            </>
                          ) : null}
                        </p>
                      </div>

                      <div className="flex shrink-0 items-center gap-2">
                        <button
                          type="button"
                          onClick={() => onStartDownload(artist, [album], selectedDiscography.sourceLabel)}
                          aria-label={`Download ZIP for ${album.title}`}
                          className="hidden items-center gap-1.5 rounded-lg border border-white/10 px-3 py-1.5 text-xs font-medium text-[#E5E7EB] transition-colors hover:bg-white/8 sm:inline-flex whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-[#D99B26]"
                        >
                          <Download className="h-3.5 w-3.5" />
                          <span>ZIP</span>
                        </button>

                        <button
                          type="button"
                          onClick={() => setExpandedAlbumId(expanded ? null : album.id)}
                          aria-expanded={expanded}
                          aria-label={`${expanded ? 'Hide' : 'Show'} tracks for ${album.title}`}
                          className="inline-flex h-9 items-center gap-1 rounded-lg px-2.5 text-xs font-medium text-[#9CA3AF] transition-colors hover:bg-white/5 hover:text-[#F3F4F6] focus-visible:outline-2 focus-visible:outline-[#D99B26]"
                        >
                          <span className="hidden sm:inline">Tracks</span>
                          {expanded ? (
                            <ChevronUp className="h-4 w-4" />
                          ) : (
                            <ChevronDown className="h-4 w-4" />
                          )}
                        </button>
                      </div>
                    </div>

                    {expanded ? (
                      <div className="border-t border-white/6 bg-[#0B0C0E]/50 px-4 py-2 sm:px-5 sm:pl-[84px]">
                        {album.tracks.length === 0 ? (
                          <p className="py-3 text-xs text-[#6B7280]">
                            Track listing unavailable for this release; album metadata and cover art will still be archived.
                          </p>
                        ) : (
                          <div className="divide-y divide-white/5">
                            {album.tracks.map((track, tIdx) => (
                              <div
                                key={track.id}
                                className="flex h-10 items-center gap-3 text-sm transition-colors hover:bg-white/3"
                              >
                                <span className="w-6 shrink-0 text-right font-mono text-xs tabular-nums text-[#6B7280]">
                                  {String(track.trackNumber).padStart(2, '0')}
                                </span>
                                <button
                                  type="button"
                                  onClick={() => onPlayTrack(track, album, albumQueue, tIdx)}
                                  disabled={
                                    settings.apiSource !== 'piped' &&
                                    settings.apiSource !== 'invidious' &&
                                    !track.previewUrl &&
                                    !track.downloadUrl
                                  }
                                  aria-label={`Play ${track.title}`}
                                  className="shrink-0 rounded p-1 text-[#9CA3AF] transition-colors hover:text-[#D99B26] disabled:opacity-25 focus-visible:outline-2 focus-visible:outline-[#D99B26]"
                                >
                                  <Play className="h-3.5 w-3.5 fill-current" />
                                </button>
                                <span className="min-w-0 flex-1 truncate text-[#E5E7EB]">
                                  {track.title}
                                </span>
                                <button
                                  type="button"
                                  onClick={() =>
                                    onAddTrackToMix({
                                      ...track,
                                      artworkUrl: album.artworkUrl,
                                      mixKey: `disc-${track.id}-${Date.now()}`,
                                    })
                                  }
                                  disabled={
                                    settings.apiSource !== 'piped' &&
                                    settings.apiSource !== 'invidious' &&
                                    !track.previewUrl &&
                                    !track.downloadUrl
                                  }
                                  aria-label={`Add ${track.title} to Playlist Mixer`}
                                  title="Add to Playlist Mixer"
                                  className="shrink-0 rounded p-1 text-[#6B7280] transition-colors hover:text-[#D99B26] disabled:opacity-25 focus-visible:outline-2 focus-visible:outline-[#D99B26]"
                                >
                                  <ListPlus className="h-4 w-4" />
                                </button>
                                <span className="shrink-0 font-mono text-xs tabular-nums text-[#6B7280]">
                                  {formatDuration(track.durationMs)}
                                </span>
                              </div>
                            ))}
                          </div>
                        )}
                      </div>
                    ) : null}
                  </div>
                );
              })}
            </div>
          )}
        </section>
      </div>
    );
  }

  return (
    <div className="space-y-8">
      {/* Hero Discovery Banner */}
      <section className="relative overflow-hidden rounded-2xl border border-white/8 bg-[#101215]">
        <img
          src={HERO_IMAGE}
          alt="Vinyl record on dark brushed aluminum turntable"
          className="absolute inset-0 h-full w-full object-cover object-center opacity-55"
        />
        <div
          className="absolute inset-0 bg-gradient-to-r from-[#0B0C0E]/96 via-[#0B0C0E]/82 to-[#0B0C0E]/45"
          aria-hidden="true"
        />

        <div className="relative z-10 max-w-2xl px-6 py-10 sm:px-10 sm:py-14">
          <p className="text-xs font-medium text-[#D99B26]">
            {activeSourceLabel}
            {settings.apiSource === 'piped' || settings.apiSource === 'invidious'
              ? ' · Full streams & downloads'
              : settings.apiSource === 'open-catalog'
                ? ' · 30s previews'
                : ''}
          </p>
          <h1 className="mt-2 font-display text-3xl font-bold tracking-tight text-[#F3F4F6] sm:text-[42px] sm:leading-[1.12]">
            Archive complete artist discographies
          </h1>
          <p className="mt-3 max-w-xl text-sm leading-relaxed text-[#D1D5DB] sm:text-[15px]">
            Search any artist or band, select albums, EPs, or singles, and compress each release into its own organized subfolder inside a local ZIP archive.
          </p>

          <form onSubmit={handleSubmit} className="mt-7 flex flex-col gap-3 sm:flex-row">
            <div className="relative flex-1">
              <Search className="pointer-events-none absolute left-3.5 top-1/2 z-10 h-4 w-4 -translate-y-1/2 text-[#9CA3AF]" />
              <label htmlFor="artist-search-input" className="sr-only">
                Search artist or band
              </label>
              <input
                id="artist-search-input"
                type="text"
                value={query}
                onChange={(e) => onQueryChange(e.target.value)}
                placeholder="Search an artist or band (e.g. Daft Punk)"
                className="h-11 w-full rounded-lg border border-white/15 bg-[#0B0C0E]/85 pl-10 pr-4 text-sm text-[#F3F4F6] placeholder-[#9CA3AF] backdrop-blur-sm transition-colors focus:border-[#D99B26] focus:outline-none"
              />
            </div>
            <button
              type="submit"
              disabled={searching || !query.trim()}
              className="h-11 whitespace-nowrap shrink-0 rounded-lg bg-[#D99B26] px-6 text-sm font-semibold text-[#0B0C0E] transition-colors hover:bg-[#E5AC3D] disabled:cursor-not-allowed disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#D99B26]"
            >
              {searching ? 'Searching...' : 'Search Catalog'}
            </button>
          </form>

          <div className="mt-4 flex flex-wrap items-center gap-2 text-xs text-[#9CA3AF]">
            <span>Try:</span>
            {SUGGESTED_ARTISTS.map((name) => (
              <button
                key={name}
                type="button"
                onClick={() => {
                  onQueryChange(name);
                  onSearch(name);
                }}
                className="rounded-md border border-white/10 bg-[#0B0C0E]/60 px-2.5 py-1 text-xs font-medium text-[#E5E7EB] transition-colors hover:border-[#D99B26]/60 hover:text-[#F5C563]"
              >
                {name}
              </button>
            ))}
          </div>
        </div>
      </section>

      {/* API Source Note (clean, honest, understated) */}
      {settings.apiSource === 'piped' ? (
        <div className="flex flex-col justify-between gap-3 border-b border-white/8 pb-5 sm:flex-row sm:items-center">
          <p className="text-xs leading-relaxed text-[#9CA3AF]">
            Using Open Music Catalog metadata paired with <span className="text-[#E5E7EB]">Piped API</span> for full-length song streaming and ZIP downloads (instance: <span className="font-mono text-[#D1D5DB]">{settings.pipedInstanceUrl}</span>)
            {settings.pipedFallbackToPreview
              ? '. Falls back to playable 30s catalog previews if public Piped instances are offline.'
              : '.'}
          </p>
          <button
            type="button"
            onClick={onOpenSettings}
            className="self-start whitespace-nowrap shrink-0 text-xs font-semibold text-[#D99B26] transition-colors hover:text-[#E5AC3D] sm:self-auto"
          >
            Manage Piped Instance
          </button>
        </div>
      ) : settings.apiSource === 'invidious' ? (
        <div className="flex flex-col justify-between gap-3 border-b border-white/8 pb-5 sm:flex-row sm:items-center">
          <p className="text-xs leading-relaxed text-[#9CA3AF]">
            Using Open Music Catalog metadata paired with <span className="text-[#E5E7EB]">Invidious</span> for full-length song streaming and ZIP downloads (instance: <span className="font-mono text-[#D1D5DB]">{settings.invidiousInstanceUrl}</span>)
            {settings.invidiousFallbackToPreview
              ? '. Falls back to playable 30s catalog previews if Invidious is unreachable.'
              : '.'}
          </p>
          <button
            type="button"
            onClick={onOpenSettings}
            className="self-start whitespace-nowrap shrink-0 text-xs font-semibold text-[#D99B26] transition-colors hover:text-[#E5AC3D] sm:self-auto"
          >
            Manage Invidious Instance
          </button>
        </div>
      ) : settings.apiSource === 'open-catalog' ? (
        <div className="flex flex-col justify-between gap-3 border-b border-white/8 pb-5 sm:flex-row sm:items-center">
          <p className="text-xs leading-relaxed text-[#9CA3AF]">
            The Open Music Catalog provides album artwork, full tracklists, and 30-second audio previews (not full songs). Switch to Piped or Invidious in Settings for full-length downloads.
          </p>
          <button
            type="button"
            onClick={onOpenSettings}
            className="self-start whitespace-nowrap shrink-0 text-xs font-semibold text-[#D99B26] transition-colors hover:text-[#E5AC3D] sm:self-auto"
          >
            Switch Audio Source
          </button>
        </div>
      ) : null}

      {/* Search Errors */}
      {searchError ? (
        <div className="flex items-start gap-3 rounded-xl border border-[#EF4444]/30 bg-[#16191E] p-5">
          <AlertCircle className="mt-0.5 h-5 w-5 shrink-0 text-[#F87171]" />
          <div>
            <p className="text-sm font-semibold text-[#F3F4F6]">Search failed</p>
            <p className="mt-0.5 text-sm text-[#9CA3AF]">{searchError}</p>
          </div>
        </div>
      ) : null}

      {/* Search Results */}
      {searching ? (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
          {Array.from({ length: 8 }).map((_, i) => (
            <div
              key={i}
              className="flex items-center gap-3 rounded-xl border border-white/6 bg-[#16191E] p-3"
            >
              <div className="h-16 w-16 shrink-0 animate-pulse rounded-lg bg-white/6" />
              <div className="flex-1 space-y-2">
                <div className="h-4 w-3/4 animate-pulse rounded bg-white/8" />
                <div className="h-3 w-1/2 animate-pulse rounded bg-white/6" />
              </div>
            </div>
          ))}
        </div>
      ) : searchResults.length > 0 ? (
        <section className="space-y-4">
          <div className="flex items-baseline justify-between gap-2">
            <h2 className="text-lg font-semibold text-[#F3F4F6]">Matching Artists</h2>
            <span className="font-mono text-xs tabular-nums text-[#9CA3AF]">
              {searchResults.length} found
            </span>
          </div>

          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
            {searchResults.map((artist) => (
              <button
                key={artist.id}
                type="button"
                onClick={() => onSelectArtist(artist)}
                className="group flex w-full items-center gap-3.5 rounded-xl border border-white/8 bg-[#101215] p-3.5 text-left transition-colors hover:border-[#D99B26]/50 hover:bg-[#16191E] focus-visible:outline-2 focus-visible:outline-[#D99B26]"
              >
                <AlbumCover
                  src={artist.artworkUrl}
                  alt={artist.name}
                  className="h-16 w-16 shrink-0 rounded-lg border border-white/10"
                />
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-semibold text-[#F3F4F6] group-hover:text-[#F5C563]">
                    {artist.name}
                  </p>
                  <p className="mt-1 truncate text-xs text-[#9CA3AF]">
                    {artist.genre}
                    {artist.albumCount ? ` · ${artist.albumCount}+ releases` : ''}
                  </p>
                </div>
                <Check className="h-4 w-4 shrink-0 text-[#D99B26] opacity-0 transition-opacity group-hover:opacity-100" />
              </button>
            ))}
          </div>
        </section>
      ) : hasSearched && !searchError ? (
        <div className="rounded-xl border border-white/8 bg-[#101215] px-6 py-12 text-center">
          <p className="text-sm font-medium text-[#F3F4F6]">No artists found for &ldquo;{query}&rdquo;</p>
          <p className="mt-1 text-xs text-[#9CA3AF]">Try a different spelling or switch API source in Settings.</p>
        </div>
      ) : null}
    </div>
  );
}
