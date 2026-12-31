import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildInvidiousStreamPath,
  extractInvidiousVideoId,
  isInvidiousInstanceUnavailableError,
  parseInvidiousInstancesList,
  pickBestInvidiousAudioStream,
  scoreInvidiousSearchCandidate,
} from './invidious.ts';

test('extractInvidiousVideoId validates video IDs cleanly', () => {
  assert.equal(extractInvidiousVideoId({ videoId: 'FGBhQbmPwH8' }), 'FGBhQbmPwH8');
  assert.equal(extractInvidiousVideoId({ videoId: '../bad' }), null);
  assert.equal(extractInvidiousVideoId({}), null);
});

test('scoreInvidiousSearchCandidate prefers matching Topic audio with matching duration', () => {
  const target = { artist: 'Daft Punk', title: 'One More Time', durationMs: 320000 };
  const exact = scoreInvidiousSearchCandidate(
    {
      type: 'video',
      videoId: 'FGBhQbmPwH8',
      title: 'One More Time',
      author: 'Daft Punk - Topic',
      lengthSeconds: 320,
    },
    target,
  );
  const remix = scoreInvidiousSearchCandidate(
    {
      type: 'video',
      videoId: 'abcd1234EFG',
      title: 'One More Time (Slowed Remix)',
      author: 'Random Channel',
      lengthSeconds: 410,
    },
    target,
  );
  assert.ok(exact > remix);
});

test('pickBestInvidiousAudioStream prefers valid M4A audio-only format over video or blocked URLs', () => {
  const best = pickBestInvidiousAudioStream([
    {
      url: 'http://127.0.0.1/evil.m4a',
      type: 'audio/mp4; codecs="mp4a.40.2"',
      bitrate: '256000',
    },
    {
      url: 'https://rr1.example.com/videoplayback?video',
      type: 'video/mp4; codecs="avc1.4d401f"',
      resolution: '720p',
      bitrate: '800000',
    },
    {
      url: 'https://rr1.example.com/videoplayback?opus',
      type: 'audio/webm; codecs="opus"',
      bitrate: '160000',
    },
    {
      url: 'https://rr1.example.com/videoplayback?m4a',
      type: 'audio/mp4; codecs="mp4a.40.2"',
      container: 'm4a',
      bitrate: '128000',
    },
  ]);

  assert.ok(best);
  assert.equal(best.fileExtension, 'm4a');
  assert.equal(best.mimeType, 'audio/mp4');
  assert.equal(best.bitrate, 128000);
  assert.equal(best.url, 'https://rr1.example.com/videoplayback?m4a');
});

test('parseInvidiousInstancesList keeps only valid HTTPS instances', () => {
  const parsed = parseInvidiousInstancesList([
    ['invidious.tiekoetter.com', { uri: 'https://invidious.tiekoetter.com', type: 'https', api: null, cors: null }],
    ['local.bad', { uri: 'http://127.0.0.1:3000', type: 'https', api: true, cors: true }],
    ['tor.onion', { uri: 'http://example.onion', type: 'onion', api: true, cors: true }],
  ]);
  assert.equal(parsed.length, 1);
  assert.equal(parsed[0].apiUrl, 'https://invidious.tiekoetter.com');
});

test('buildInvidiousStreamPath encodes query cleanly and detects unavailable errors', () => {
  const p = buildInvidiousStreamPath({
    artist: 'Kiss',
    title: 'Reach For The Stars',
    instanceUrl: 'https://invidious.tiekoetter.com',
    autoFailover: true,
    download: true,
  });
  assert.ok(p.startsWith('/api/invidious/stream?'));
  assert.ok(p.includes('download=1'));
  assert.equal(
    isInvidiousInstanceUnavailableError('Could not reach a working Invidious instance (invidious.tiekoetter.com: HTTP 403).'),
    true,
  );
  assert.equal(isInvidiousInstanceUnavailableError('Local file missing'), false);
});
