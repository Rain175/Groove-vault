import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildArchiveFolderTree,
  buildM3uPlaylist,
  buildMixedAlbum,
  buildZipFileName,
  classifyReleaseType,
  computeRetryDelay,
  extractYear,
  formatAlbumFolderName,
  formatBytes,
  formatDuration,
  formatTrackFileName,
  hasMultipleArtists,
  isPrivateOrBlockedHost,
  isSafeImageUrl,
  parseUploadedTrackName,
  reorderList,
  sanitizePathSegment,
  validateCustomApiUrl,
} from './archive';
import type { AlbumItem } from '../types/music';

test('sanitizePathSegment removes traversal, invalid chars, and reserved Windows names', () => {
  assert.equal(sanitizePathSegment('../../etc/passwd'), 'etc passwd');
  assert.equal(sanitizePathSegment('AC/DC: Live* "2024"?'), 'AC DC Live 2024');
  assert.equal(sanitizePathSegment('CON'), '_CON');
  assert.equal(sanitizePathSegment('   ...   ', 'Fallback'), 'Fallback');
});

test('extractYear extracts four-digit release year safely', () => {
  assert.equal(extractYear('2001-03-12T08:00:00Z'), '2001');
  assert.equal(extractYear('1997'), '1997');
  assert.equal(extractYear(''), 'Unknown');
});

test('classifyReleaseType detects compilations, EPs, singles, and full albums', () => {
  assert.equal(classifyReleaseType(14, 'Discovery'), 'album');
  assert.equal(classifyReleaseType(18, 'Greatest Hits'), 'compilation');
  assert.equal(classifyReleaseType(5, 'Midnight - EP'), 'ep');
  assert.equal(classifyReleaseType(2, 'One More Time - Single'), 'single');
  assert.equal(classifyReleaseType(1, 'Instant Crush'), 'single');
  assert.equal(classifyReleaseType(5, 'Demo Tapes'), 'ep');
});

test('formatAlbumFolderName respects all folder naming templates', () => {
  const album = { title: 'Random Access Memories', year: '2013' };
  assert.equal(formatAlbumFolderName(album, 0, 'year-album'), '2013 - Random Access Memories');
  assert.equal(
    formatAlbumFolderName(album, 2, 'index-album-year'),
    '03 - Random Access Memories (2013)',
  );
  assert.equal(formatAlbumFolderName(album, 0, 'album-only'), 'Random Access Memories');
});

test('formatTrackFileName pads track numbers and supports multi-disc prefixes', () => {
  assert.equal(
    formatTrackFileName(
      { title: 'Give Life Back to Music', trackNumber: 1, discNumber: 1, fileExtension: 'm4a' },
      false,
    ),
    '01 - Give Life Back to Music.m4a',
  );
  assert.equal(
    formatTrackFileName(
      { title: 'Echoes', trackNumber: 4, discNumber: 2, fileExtension: '.MP3' },
      true,
    ),
    '2-04 - Echoes.mp3',
  );
});

test('buildZipFileName formats full discography and single album ZIP names', () => {
  assert.equal(
    buildZipFileName('Daft Punk', 6),
    'Daft Punk - Discography (6 Releases).zip',
  );
  assert.equal(
    buildZipFileName('Daft Punk', 1, 'Discovery'),
    'Daft Punk - Discovery.zip',
  );
});

test('buildM3uPlaylist outputs valid EXTM3U content', () => {
  const playlist = buildM3uPlaylist({
    title: 'Discovery',
    artistName: 'Daft Punk',
    discCount: 1,
    tracks: [
      {
        id: '1',
        title: 'One More Time',
        artistName: 'Daft Punk',
        albumId: 'a1',
        albumTitle: 'Discovery',
        trackNumber: 1,
        discNumber: 1,
        durationMs: 320000,
        fileExtension: 'm4a',
      },
    ],
  });
  assert.ok(playlist.startsWith('#EXTM3U\n#PLAYLIST:Daft Punk - Discovery\n'));
  assert.ok(playlist.includes('#EXTINF:320,Daft Punk - One More Time'));
  assert.ok(playlist.includes('01 - One More Time.m4a'));
});

test('formatBytes and formatDuration produce clean readable units', () => {
  assert.equal(formatBytes(0), '0 B');
  assert.equal(formatBytes(1536), '1.5 KB');
  assert.equal(formatBytes(5 * 1024 * 1024), '5.0 MB');
  assert.equal(formatDuration(185000), '3:05');
  assert.equal(formatDuration(0), '0:00');
});

test('computeRetryDelay applies capped exponential backoff', () => {
  assert.equal(computeRetryDelay(0, 500, 3000), 500);
  assert.equal(computeRetryDelay(1, 500, 3000), 1000);
  assert.equal(computeRetryDelay(2, 500, 3000), 2000);
  assert.equal(computeRetryDelay(5, 500, 3000), 3000);
});

test('validateCustomApiUrl and isPrivateOrBlockedHost block unsafe targets', () => {
  assert.equal(isPrivateOrBlockedHost('127.0.0.1'), true);
  assert.equal(isPrivateOrBlockedHost('localhost'), true);
  assert.equal(isPrivateOrBlockedHost('169.254.169.254'), true);
  assert.equal(isPrivateOrBlockedHost('10.0.0.5'), true);
  assert.equal(isPrivateOrBlockedHost('192.168.1.20'), true);
  assert.equal(isPrivateOrBlockedHost('api.kadhan.example'), false);

  assert.equal(validateCustomApiUrl('http://127.0.0.1:8080').valid, false);
  assert.equal(validateCustomApiUrl('ftp://music.example.com').valid, false);
  const ok = validateCustomApiUrl('https://music.example.com/api///');
  assert.equal(ok.valid, true);
  assert.equal(ok.normalized, 'https://music.example.com/api');
});

test('buildArchiveFolderTree builds root folder, metadata files, and album subfolders', () => {
  const sampleAlbums: AlbumItem[] = [
    {
      id: '10',
      title: 'Homework',
      artistId: '1',
      artistName: 'Daft Punk',
      releaseDate: '1997-01-20',
      year: '1997',
      genre: 'Electronic',
      releaseType: 'album',
      artworkUrl: 'https://example.com/art.jpg',
      trackCount: 1,
      discCount: 1,
      tracks: [
        {
          id: 't1',
          title: 'Daftendirekt',
          artistName: 'Daft Punk',
          albumId: '10',
          albumTitle: 'Homework',
          trackNumber: 1,
          discNumber: 1,
          durationMs: 164000,
          fileExtension: 'm4a',
        },
      ],
    },
  ];

  const tree = buildArchiveFolderTree('Daft Punk', sampleAlbums, 'year-album');
  assert.equal(tree.name, 'Daft Punk');
  assert.equal(tree.children?.[0]?.name, 'discography.json');
  const folder = tree.children?.[1];
  assert.equal(folder?.type, 'folder');
  assert.equal(folder?.name, '1997 - Homework');
  assert.deepEqual(
    folder?.children?.map((c) => c.name),
    ['cover.jpg', 'album.json', 'tracklist.m3u', '01 - Daftendirekt.m4a'],
  );
});

test('playlist mixer helpers detect multiple artists, reorder cleanly, validate cover URLs, and build unified album', () => {
  assert.equal(hasMultipleArtists([{ artistName: 'Daft Punk' }, { artistName: 'daft punk' }]), false);
  assert.equal(hasMultipleArtists([{ artistName: 'Daft Punk' }, { artistName: 'Radiohead' }]), true);

  assert.deepEqual(reorderList(['a', 'b', 'c'], 2, 0), ['c', 'a', 'b']);
  assert.deepEqual(reorderList(['a', 'b'], 0, 5), ['a', 'b']);

  assert.equal(isSafeImageUrl('http://169.254.169.254/latest/meta-data').valid, false);
  assert.equal(isSafeImageUrl('javascript:alert(1)').valid, false);
  assert.equal(isSafeImageUrl('https://cdn.example.com/cover.jpg').valid, true);

  const album = buildMixedAlbum({
    id: 'mix-1',
    title: 'Late Night Drive',
    albumArtist: 'Various Artists',
    year: '2026',
    genre: 'Electronic',
    coverUrl: 'https://cdn.example.com/cover.jpg',
    isCompilation: true,
    tracks: [
      {
        id: 't1',
        title: 'Veridis Quo',
        artistName: 'Daft Punk',
        durationMs: 345000,
        fileExtension: 'm4a',
      },
      {
        id: 't2',
        title: 'Everything In Its Right Place',
        artistName: 'Radiohead',
        durationMs: 251000,
        fileExtension: 'm4a',
      },
    ],
  });

  assert.equal(album.releaseType, 'compilation');
  assert.equal(album.trackCount, 2);
  assert.equal(album.tracks[0].trackNumber, 1);
  assert.equal(album.tracks[1].trackNumber, 2);
  assert.equal(album.tracks[0].albumTitle, 'Late Night Drive');
  assert.equal(album.tracks[1].albumTitle, 'Late Night Drive');
});

test('parseUploadedTrackName extracts artist, title, and safe audio extension', () => {
  assert.deepEqual(parseUploadedTrackName('01 - Daft Punk - Veridis Quo.mp3'), {
    artistName: 'Daft Punk',
    title: 'Veridis Quo',
    fileExtension: 'mp3',
  });
  assert.deepEqual(parseUploadedTrackName('Midnight Jam.m4a'), {
    artistName: 'Unknown Artist',
    title: 'Midnight Jam',
    fileExtension: 'm4a',
  });
  assert.deepEqual(parseUploadedTrackName('04_Radiohead - Creep.mp4'), {
    artistName: 'Radiohead',
    title: 'Creep',
    fileExtension: 'm4a',
  });
});

