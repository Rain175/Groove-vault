import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildPipedStreamPath,
  extractPipedVideoId,
  isPipedInstanceUnavailableError,
  parsePipedInstancesMarkdown,
  pickBestPipedAudioStream,
  scorePipedSearchCandidate,
} from './piped.ts';

test('parsePipedInstancesMarkdown extracts valid public HTTPS API instances and skips blocked ones', () => {
  const md = [
    'Instance Name | Instance API URL | Instance Location(s) | CDN | Registered Users',
    '--- | --- | --- | --- | ---',
    'kavin.rocks (Official) | https://pipedapi.kavin.rocks | US | Yes | badge',
    'local bad | http://127.0.0.1:8080 | Local | No | badge',
    'leptons.xyz | https://pipedapi.leptons.xyz/ | AT | Yes | badge',
    'duplicate | https://pipedapi.kavin.rocks | US | Yes | badge',
  ].join('\n');

  const parsed = parsePipedInstancesMarkdown(md);
  assert.equal(parsed.length, 2);
  assert.equal(parsed[0].apiUrl, 'https://pipedapi.kavin.rocks');
  assert.equal(parsed[0].cdn, true);
  assert.equal(parsed[1].apiUrl, 'https://pipedapi.leptons.xyz');
});

test('extractPipedVideoId handles both explicit videoId and watch URLs', () => {
  assert.equal(extractPipedVideoId({ videoId: 'FGBhQbmPwH8' }), 'FGBhQbmPwH8');
  assert.equal(extractPipedVideoId({ url: '/watch?v=dQw4w9WgXcQ&list=abc' }), 'dQw4w9WgXcQ');
  assert.equal(extractPipedVideoId({ url: '/channel/UC12345' }), null);
});

test('scorePipedSearchCandidate prefers exact official audio tracks matching duration over remixes/shorts', () => {
  const target = { artist: 'Daft Punk', title: 'One More Time', durationMs: 320000 };

  const topicScore = scorePipedSearchCandidate(
    {
      type: 'stream',
      url: '/watch?v=FGBhQbmPwH8',
      title: 'One More Time',
      uploaderName: 'Daft Punk - Topic',
      duration: 321,
    },
    target,
  );

  const remixScore = scorePipedSearchCandidate(
    {
      type: 'stream',
      url: '/watch?v=abcd1234EFG',
      title: 'One More Time (Slowed + Reverb Remix)',
      uploaderName: 'Random Channel',
      duration: 410,
    },
    target,
  );

  const shortScore = scorePipedSearchCandidate(
    {
      type: 'stream',
      url: '/watch?v=short123456',
      title: 'One More Time',
      uploaderName: 'Daft Punk',
      duration: 30,
      isShort: true,
    },
    target,
  );

  assert.ok(topicScore > remixScore);
  assert.ok(topicScore > shortScore);
  assert.ok(shortScore < 0);
});

test('pickBestPipedAudioStream prefers valid M4A audio stream for iTunes tagging compatibility', () => {
  const best = pickBestPipedAudioStream([
    {
      url: 'http://127.0.0.1/evil.m4a',
      format: 'M4A',
      mimeType: 'audio/mp4',
      bitrate: 320000,
      videoOnly: false,
    },
    {
      url: 'https://pipedproxy.example/videoplayback?opus',
      format: 'WEBM',
      mimeType: 'audio/webm; codecs="opus"',
      bitrate: 160000,
      videoOnly: false,
    },
    {
      url: 'https://pipedproxy.example/videoplayback?aac128',
      format: 'M4A',
      mimeType: 'audio/mp4; codecs="mp4a.40.2"',
      bitrate: 128000,
      quality: '128 kbps',
      videoOnly: false,
    },
    {
      url: 'https://pipedproxy.example/videoplayback?videoonly',
      format: 'M4A',
      mimeType: 'audio/mp4',
      bitrate: 256000,
      videoOnly: true,
    },
  ]);

  assert.ok(best);
  assert.equal(best.fileExtension, 'm4a');
  assert.equal(best.mimeType, 'audio/mp4');
  assert.equal(best.bitrate, 128000);
  assert.equal(best.url, 'https://pipedproxy.example/videoplayback?aac128');
});

test('buildPipedStreamPath encodes track metadata and download flag cleanly', () => {
  const path = buildPipedStreamPath({
    artist: 'Daft Punk',
    title: 'Veridis Quo',
    durationMs: 345000,
    instanceUrl: 'https://pipedapi.kavin.rocks',
    autoFailover: true,
    download: true,
  });
  assert.ok(path.startsWith('/api/piped/stream?'));
  assert.ok(path.includes('artist=Daft+Punk'));
  assert.ok(path.includes('title=Veridis+Quo'));
  assert.ok(path.includes('download=1'));
  assert.ok(path.includes('failover=1'));
});

test('isPipedInstanceUnavailableError identifies outage responses without flagging track-level errors', () => {
  assert.equal(
    isPipedInstanceUnavailableError(
      'Could not find a working Piped match (pipedapi.kavin.rocks: HTTP 525; pipedapi.leptons.xyz: HTTP 502)',
    ),
    true,
  );
  assert.equal(isPipedInstanceUnavailableError('Piped audio stream error: fetch failed'), true);
  assert.equal(isPipedInstanceUnavailableError('HTTP 410'), true);
  assert.equal(isPipedInstanceUnavailableError('API endpoint is unavailable (HTTP 404).'), true);
  assert.equal(
    isPipedInstanceUnavailableError('Could not reach a working Piped instance (pipedapi.kavin.rocks: HTTP 525).'),
    true,
  );
  assert.equal(isPipedInstanceUnavailableError('Unsupported media content type.'), false);
  assert.equal(isPipedInstanceUnavailableError('Local track file not found'), false);
});

