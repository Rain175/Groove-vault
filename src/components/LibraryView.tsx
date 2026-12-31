import { useMemo, useState } from 'react';
import {
  ArrowLeft,
  ChevronDown,
  ChevronUp,
  Download,
  FolderArchive,
  FolderTree,
  ListPlus,
  Play,
  Search,
  Trash2,
} from 'lucide-react';
import type { MixerTrack, SavedAlbumRecord, SavedArchive, TrackItem } from '../types/music';
import { buildArchiveFolderTree, formatBytes, formatDuration } from '../utils/archive';
import { AlbumCover } from './AlbumCover';
import { FolderTreePreview } from './FolderTreePreview';

const EMPTY_LIBRARY_IMAGE = '/src/assets/images/empty_library_crate_1798712856210.jpg';

interface LibraryViewProps {
  archives: SavedArchive[];
  selectedArchive: SavedArchive | null;
  onSelectArchive: (archive: SavedArchive | null) => void;
  onDownloadFullZip: (archive: SavedArchive) => void;
  onExportAlbumZip: (archive: SavedArchive, album: SavedAlbumRecord) => void;
  onRequestDelete: (archive: SavedArchive) => void;
  onAddTrackToMix: (track: MixerTrack) => void;
  onPlayTrack: (
    track: TrackItem,
    album: SavedAlbumRecord,
    archiveId: string,
    queue: Array<{ track: TrackItem; album: SavedAlbumRecord; archiveId: string }>,
    index: number,
  ) => void;
  onGoDiscover: () => void;
}

export function LibraryView({
  archives,
  selectedArchive,
  onSelectArchive,
  onDownloadFullZip,
  onExportAlbumZip,
  onRequestDelete,
  onAddTrackToMix,
  onPlayTrack,
  onGoDiscover,
}: LibraryViewProps) {
  const [filterText, setFilterText] = useState('');
  const [sortBy, setSortBy] = useState<'recent' | 'name' | 'size'>('recent');
  const [expandedAlbumId, setExpandedAlbumId] = useState<string | null>(null);
  const [showTree, setShowTree] = useState(false);

  const filteredArchives = useMemo(() => {
    const term = filterText.trim().toLowerCase();
    const list = archives.filter((arc) => {
      if (!term) return true;
      return (
        arc.artist.name.toLowerCase().includes(term) ||
        arc.albums.some((al) => al.title.toLowerCase().includes(term))
      );
    });
    return [...list].sort((a, b) => {
      if (sortBy === 'name') return a.artist.name.localeCompare(b.artist.name);
      if (sortBy === 'size') return b.zipSizeBytes - a.zipSizeBytes;
      return new Date(b.savedAt).getTime() - new Date(a.savedAt).getTime();
    });
  }, [archives, filterText, sortBy]);

  const totals = useMemo(
    () => ({
      archives: archives.length,
      albums: archives.reduce((s, a) => s + a.albumCount, 0),
      tracks: archives.reduce((s, a) => s + a.audioFileCount, 0),
      bytes: archives.reduce((s, a) => s + a.zipSizeBytes, 0),
    }),
    [archives],
  );

  if (selectedArchive) {
    const folderTree = buildArchiveFolderTree(
      selectedArchive.rootFolderName,
      selectedArchive.albums,
      selectedArchive.folderTemplate,
      {
        includeArtwork: selectedArchive.albums.some((a) => Boolean(a.coverZipPath)),
        includeMetadataJson: selectedArchive.albums.some((a) => Boolean(a.metadataZipPath)),
        includeM3uPlaylist: selectedArchive.albums.some((a) => Boolean(a.playlistZipPath)),
      },
    );

    return (
      <div className="space-y-8">
        <section className="flex flex-col justify-between gap-6 border-b border-white/8 pb-8 lg:flex-row lg:items-end">
          <div className="flex flex-col gap-5 sm:flex-row sm:items-end">
            <AlbumCover
              src={selectedArchive.coverUrl}
              alt={selectedArchive.artist.name}
              className="h-28 w-28 shrink-0 rounded-xl border border-white/10 sm:h-32 sm:w-32"
            />
            <div className="min-w-0">
              <button
                type="button"
                onClick={() => {
                  onSelectArchive(null);
                  setShowTree(false);
                }}
                className="mb-2 inline-flex items-center gap-1.5 text-xs font-medium text-[#9CA3AF] transition-colors hover:text-[#F3F4F6]"
              >
                <ArrowLeft className="h-3.5 w-3.5" />
                Back to Library
              </button>
              <h1 className="font-display text-3xl font-bold tracking-tight text-[#F3F4F6] sm:text-4xl">
                {selectedArchive.artist.name}
              </h1>
              <p className="mt-2 flex flex-wrap items-center gap-x-2 gap-y-1 text-sm text-[#9CA3AF]">
                <span className="tabular-nums">
                  {selectedArchive.albumCount}{' '}
                  {selectedArchive.albumCount === 1 ? 'album subfolder' : 'album subfolders'}
                </span>
                <span aria-hidden="true">·</span>
                <span className="tabular-nums">{selectedArchive.audioFileCount} saved audio files</span>
                <span aria-hidden="true">·</span>
                <span className="font-mono tabular-nums text-[#E5E7EB]">
                  {formatBytes(selectedArchive.zipSizeBytes)}
                </span>
                <span aria-hidden="true">·</span>
                <span>{selectedArchive.sourceLabel}</span>
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <button
              type="button"
              onClick={() => setShowTree((prev) => !prev)}
              aria-expanded={showTree}
              className="inline-flex whitespace-nowrap shrink-0 items-center gap-2 rounded-lg border border-white/10 bg-[#16191E] px-4 py-2.5 text-sm font-medium text-[#E5E7EB] transition-colors hover:bg-[#1D2128]"
            >
              <FolderTree className="h-4 w-4 text-[#9CA3AF]" />
              <span>Folder Tree</span>
            </button>

            <button
              type="button"
              onClick={() => onDownloadFullZip(selectedArchive)}
              className="inline-flex whitespace-nowrap shrink-0 items-center gap-2 rounded-lg bg-[#D99B26] px-5 py-2.5 text-sm font-semibold text-[#0B0C0E] transition-colors hover:bg-[#E5AC3D]"
            >
              <Download className="h-4 w-4" />
              <span>Save Full ZIP</span>
            </button>

            <button
              type="button"
              onClick={() => onRequestDelete(selectedArchive)}
              aria-label={`Delete archive ${selectedArchive.artist.name}`}
              className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-lg border border-white/10 text-[#9CA3AF] transition-colors hover:border-[#EF4444]/50 hover:text-[#F87171]"
            >
              <Trash2 className="h-4 w-4" />
            </button>
          </div>
        </section>

        {showTree ? (
          <section className="space-y-3">
            <h2 className="text-base font-semibold text-[#F3F4F6]">Saved ZIP Contents</h2>
            <FolderTreePreview root={folderTree} defaultExpandedCount={3} />
          </section>
        ) : null}

        <section className="space-y-4">
          <div className="flex items-baseline justify-between gap-2">
            <h2 className="text-lg font-semibold text-[#F3F4F6]">Album Subfolders</h2>
            <span className="font-mono text-xs text-[#6B7280]">{selectedArchive.zipFileName}</span>
          </div>

          <div className="divide-y divide-white/8 rounded-xl border border-white/8 bg-[#101215]">
            {selectedArchive.albums.map((album) => {
              const expanded = expandedAlbumId === album.id;
              const queue = album.tracks.map((track) => ({
                track,
                album,
                archiveId: selectedArchive.id,
              }));

              return (
                <div key={album.id}>
                  <div className="flex items-center gap-4 px-4 py-3.5 sm:px-5">
                    <AlbumCover
                      src={album.artworkUrl}
                      alt={album.title}
                      className="h-14 w-14 shrink-0 rounded-md border border-white/10"
                    />
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm font-semibold text-[#F3F4F6] sm:text-base">
                        {album.title}
                      </p>
                      <p className="mt-0.5 truncate font-mono text-xs text-[#6B7280]">
                        {selectedArchive.rootFolderName}/{album.folderName}/
                      </p>
                      <p className="mt-0.5 text-xs text-[#9CA3AF] tabular-nums">
                        {album.year} · {album.audioFilesCount}/{album.tracks.length} audio saved
                        {album.failedTracksCount > 0 ? ` · ${album.failedTracksCount} skipped` : ''}
                      </p>
                    </div>

                    <div className="flex shrink-0 items-center gap-2">
                      <button
                        type="button"
                        onClick={() => onExportAlbumZip(selectedArchive, album)}
                        className="hidden whitespace-nowrap items-center gap-1.5 rounded-lg border border-white/10 px-3 py-1.5 text-xs font-medium text-[#E5E7EB] transition-colors hover:bg-white/5 sm:inline-flex"
                      >
                        <Download className="h-3.5 w-3.5" />
                        <span>Album ZIP</span>
                      </button>

                      <button
                        type="button"
                        onClick={() => setExpandedAlbumId(expanded ? null : album.id)}
                        aria-expanded={expanded}
                        aria-label={`${expanded ? 'Hide' : 'Show'} tracks in ${album.title}`}
                        className="inline-flex h-9 items-center gap-1 rounded-lg px-2.5 text-xs font-medium text-[#9CA3AF] transition-colors hover:bg-white/5 hover:text-[#F3F4F6]"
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
                    <div className="border-t border-white/6 bg-[#0B0C0E]/55 px-4 py-2 sm:px-5 sm:pl-[92px]">
                      {album.tracks.length === 0 ? (
                        <p className="py-3 text-xs text-[#6B7280]">No audio tracks indexed in this folder.</p>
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
                                onClick={() =>
                                  onPlayTrack(track, album, selectedArchive.id, queue, tIdx)
                                }
                                aria-label={`Play ${track.title} from local archive`}
                                className="shrink-0 rounded p-1 text-[#9CA3AF] transition-colors hover:text-[#D99B26]"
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
                                    originArchiveId: selectedArchive.id,
                                    originZipPath: track.zipPath,
                                    mixKey: `lib-${selectedArchive.id}-${track.id}-${Date.now()}`,
                                  })
                                }
                                aria-label={`Add ${track.title} to Playlist Mixer`}
                                title="Add to Playlist Mixer"
                                className="shrink-0 rounded p-1 text-[#6B7280] transition-colors hover:text-[#D99B26] focus-visible:outline-2 focus-visible:outline-[#D99B26]"
                              >
                                <ListPlus className="h-4 w-4" />
                              </button>
                              {track.sizeBytes ? (
                                <span className="hidden shrink-0 font-mono text-xs tabular-nums text-[#6B7280] sm:inline">
                                  {formatBytes(track.sizeBytes)}
                                </span>
                              ) : null}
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
        </section>
      </div>
    );
  }

  if (archives.length === 0) {
    return (
      <div className="mx-auto flex max-w-2xl flex-col items-center rounded-2xl border border-white/8 bg-[#101215] p-6 text-center sm:p-10">
        <div className="w-full max-w-md overflow-hidden rounded-xl border border-white/8">
          <img
            src={EMPTY_LIBRARY_IMAGE}
            alt="Minimalist dark walnut record shelf"
            className="aspect-[4/3] w-full object-cover"
          />
        </div>
        <h1 className="mt-6 font-display text-2xl font-bold text-[#F3F4F6]">
          Your local archive is empty
        </h1>
        <p className="mt-2 max-w-md text-sm leading-relaxed text-[#9CA3AF]">
          Scrape an artist discography and compress it into album subfolders. Every downloaded ZIP archive stays right here for offline browsing, track playback, and re-exporting.
        </p>
        <button
          type="button"
          onClick={onGoDiscover}
          className="mt-6 inline-flex whitespace-nowrap items-center gap-2 rounded-lg bg-[#D99B26] px-5 py-2.5 text-sm font-semibold text-[#0B0C0E] transition-colors hover:bg-[#E5AC3D]"
        >
          Browse Artists
        </button>
      </div>
    );
  }

  return (
    <div className="space-y-8">
      <section className="flex flex-col justify-between gap-4 border-b border-white/8 pb-6 sm:flex-row sm:items-end">
        <div>
          <h1 className="font-display text-3xl font-bold tracking-tight text-[#F3F4F6]">
            Local Library
          </h1>
          <p className="mt-1.5 flex flex-wrap items-center gap-x-2 text-sm text-[#9CA3AF]">
            <span className="tabular-nums">{totals.archives} {totals.archives === 1 ? 'archive' : 'archives'}</span>
            <span aria-hidden="true">·</span>
            <span className="tabular-nums">{totals.albums} album folders</span>
            <span aria-hidden="true">·</span>
            <span className="tabular-nums">{totals.tracks} saved audio files</span>
            <span aria-hidden="true">·</span>
            <span className="font-mono tabular-nums text-[#E5E7EB]">{formatBytes(totals.bytes)}</span>
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <div className="relative">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#6B7280]" />
            <input
              type="text"
              value={filterText}
              onChange={(e) => setFilterText(e.target.value)}
              placeholder="Filter saved music..."
              aria-label="Filter saved music"
              className="w-52 rounded-lg border border-white/10 bg-[#101215] py-2 pl-8 pr-3 text-sm text-[#F3F4F6] placeholder-[#6B7280] focus:border-[#D99B26] focus:outline-none"
            />
          </div>

          <select
            value={sortBy}
            onChange={(e) => setSortBy(e.target.value as 'recent' | 'name' | 'size')}
            aria-label="Sort library"
            className="rounded-lg border border-white/10 bg-[#101215] px-3 py-2 text-sm text-[#E5E7EB] focus:border-[#D99B26] focus:outline-none"
          >
            <option value="recent">Recently saved</option>
            <option value="name">Artist name</option>
            <option value="size">Archive size</option>
          </select>
        </div>
      </section>

      {filteredArchives.length === 0 ? (
        <div className="rounded-xl border border-white/8 bg-[#101215] px-6 py-12 text-center text-sm text-[#9CA3AF]">
          No saved archives match &ldquo;{filterText}&rdquo;.
        </div>
      ) : (
        <div className="grid gap-5 sm:grid-cols-2 xl:grid-cols-3">
          {filteredArchives.map((archive) => (
            <article
              key={archive.id}
              className="group flex flex-col overflow-hidden rounded-xl border border-white/8 bg-[#101215] transition-colors hover:border-white/18"
            >
              <button
                type="button"
                onClick={() => onSelectArchive(archive)}
                className="flex flex-1 flex-col text-left focus-visible:outline-2 focus-visible:outline-inset focus-visible:outline-[#D99B26]"
              >
                <div className="relative aspect-[16/10] w-full overflow-hidden bg-[#16191E]">
                  <AlbumCover
                    src={archive.coverUrl}
                    alt={archive.artist.name}
                    className="h-full w-full"
                    imgClassName="group-hover:scale-[1.03] transition-transform duration-300"
                  />
                  <div
                    className="absolute inset-0 bg-gradient-to-t from-[#0B0C0E]/90 via-[#0B0C0E]/25 to-transparent"
                    aria-hidden="true"
                  />
                  <div className="absolute inset-x-0 bottom-0 p-4">
                    <h2 className="truncate font-display text-xl font-bold text-[#F3F4F6]">
                      {archive.artist.name}
                    </h2>
                    <p className="mt-0.5 text-xs text-[#D1D5DB] tabular-nums">
                      {archive.albumCount} {archive.albumCount === 1 ? 'album folder' : 'album folders'}
                      <span aria-hidden="true"> · </span>
                      {archive.audioFileCount} tracks
                      <span aria-hidden="true"> · </span>
                      <span className="font-mono">{formatBytes(archive.zipSizeBytes)}</span>
                    </p>
                  </div>
                </div>
              </button>

              <div className="flex items-center justify-between gap-2 border-t border-white/8 px-4 py-3">
                <button
                  type="button"
                  onClick={() => onSelectArchive(archive)}
                  className="inline-flex items-center gap-1.5 text-xs font-medium text-[#E5E7EB] transition-colors hover:text-[#F5C563]"
                >
                  <FolderArchive className="h-3.5 w-3.5 text-[#D99B26]" />
                  <span>Browse folders</span>
                </button>

                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    onClick={() => onDownloadFullZip(archive)}
                    aria-label={`Download ZIP for ${archive.artist.name}`}
                    className="rounded-lg p-2 text-[#9CA3AF] transition-colors hover:bg-white/5 hover:text-[#F3F4F6]"
                  >
                    <Download className="h-4 w-4" />
                  </button>
                  <button
                    type="button"
                    onClick={() => onRequestDelete(archive)}
                    aria-label={`Delete archive ${archive.artist.name}`}
                    className="rounded-lg p-2 text-[#9CA3AF] transition-colors hover:bg-white/5 hover:text-[#F87171]"
                  >
                    <Trash2 className="h-4 w-4" />
                  </button>
                </div>
              </div>
            </article>
          ))}
        </div>
      )}
    </div>
  );
}
