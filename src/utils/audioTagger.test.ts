import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { embedAudioMetadata, tagMp3Buffer, tagMp4Buffer } from './audioTagger';

function makeMinimalMp4(): Uint8Array {
  const enc = new TextEncoder();
  const makeBox = (type: string, body: Uint8Array) => {
    const out = new Uint8Array(8 + body.length);
    const dv = new DataView(out.buffer);
    dv.setUint32(0, out.length, false);
    for (let i = 0; i < 4; i += 1) out[4 + i] = type.charCodeAt(i);
    out.set(body, 8);
    return out;
  };
  const concat = (parts: Uint8Array[]) => {
    const total = parts.reduce((n, p) => n + p.length, 0);
    const out = new Uint8Array(total);
    let pos = 0;
    for (const p of parts) {
      out.set(p, pos);
      pos += p.length;
    }
    return out;
  };

  const ftyp = makeBox('ftyp', enc.encode('M4A \x00\x00\x02\x00isomiso2'));
  const mvhd = makeBox('mvhd', new Uint8Array(100));
  const stcoBody = new Uint8Array(12);
  const stcoView = new DataView(stcoBody.buffer);
  stcoView.setUint32(4, 1, false);
  // Placeholder offset, filled once moov length is known
  const mdatPayload = new Uint8Array([0xde, 0xad, 0xbe, 0xef]);
  const mdat = makeBox('mdat', mdatPayload);

  const buildMoov = (offset: number) => {
    stcoView.setUint32(8, offset, false);
    const stco = makeBox('stco', stcoBody);
    const stbl = makeBox('stbl', stco);
    const minf = makeBox('minf', stbl);
    const mdia = makeBox('mdia', minf);
    const trak = makeBox('trak', mdia);
    return makeBox('moov', concat([mvhd, trak]));
  };

  const dummyMoov = buildMoov(0);
  const mdatDataOffset = ftyp.length + dummyMoov.length + 8;
  const realMoov = buildMoov(mdatDataOffset);
  return concat([ftyp, realMoov, mdat]);
}

test('tagMp4Buffer writes iTunes atoms and shifts stco chunk offset by exact moov delta', () => {
  const original = makeMinimalMp4();
  const fakeJpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]);
  const tagged = tagMp4Buffer(original, {
    title: 'One More Time',
    artist: 'Daft Punk',
    albumArtist: 'Daft Punk',
    album: 'Discovery',
    year: '2001',
    releaseDate: '2001-03-12',
    genre: 'Dance',
    trackNumber: 1,
    totalTracks: 14,
    discNumber: 1,
    totalDiscs: 1,
    coverData: fakeJpeg,
    coverMimeType: 'image/jpeg',
  });

  const delta = tagged.length - original.length;
  assert.ok(delta > 0, 'Tagged MP4 should grow by metadata atom size');

  const taggedText = new TextDecoder('latin1').decode(tagged);
  assert.ok(taggedText.includes('mdirappl'), 'Contains iTunes hdlr atom');
  assert.ok(taggedText.includes('\xa9nam'), 'Contains title atom');
  assert.ok(taggedText.includes('\xa9ART'), 'Contains artist atom');
  assert.ok(taggedText.includes('aART'), 'Contains album artist atom');
  assert.ok(taggedText.includes('\xa9alb'), 'Contains album atom');
  assert.ok(taggedText.includes('trkn'), 'Contains track number atom');
  assert.ok(taggedText.includes('disk'), 'Contains disc number atom');
  assert.ok(taggedText.includes('covr'), 'Contains cover artwork atom');
  assert.ok(taggedText.includes('One More Time'));
  assert.ok(taggedText.includes('Discovery'));

  // Verify stco now points straight to 0xde 0xad 0xbe 0xef inside mdat
  const stcoIdx = taggedText.indexOf('stco');
  assert.ok(stcoIdx > 0);
  const dv = new DataView(tagged.buffer, tagged.byteOffset, tagged.byteLength);
  const shiftedOffset = dv.getUint32(stcoIdx + 12, false);
  assert.deepEqual(
    Array.from(tagged.slice(shiftedOffset, shiftedOffset + 4)),
    [0xde, 0xad, 0xbe, 0xef],
  );
});

test('tagMp4Buffer preserves existing atoms and produces ffprobe-readable tags on real sample.m4a', (t) => {
  const samplePath = '/tmp/sample.m4a';
  if (!fs.existsSync(samplePath)) {
    t.skip('No local /tmp/sample.m4a fixture present');
    return;
  }

  const raw = new Uint8Array(fs.readFileSync(samplePath));
  const fakeJpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00]);
  const tagged = embedAudioMetadata(raw, 'm4a', {
    title: 'Get Lucky (Drumless Edition)',
    artist: 'Daft Punk & Pharrell Williams',
    albumArtist: 'Daft Punk',
    album: 'Random Access Memories (Drumless Edition)',
    year: '2023',
    releaseDate: '2023-11-17',
    genre: 'Dance',
    trackNumber: 8,
    totalTracks: 13,
    discNumber: 1,
    totalDiscs: 1,
    coverData: fakeJpeg,
  });

  const outFile = path.join(os.tmpdir(), `groovevault-tagged-${Date.now()}.m4a`);
  fs.writeFileSync(outFile, tagged);
  try {
    const out = execFileSync(
      'ffprobe',
      ['-v', 'quiet', '-print_format', 'json', '-show_format', outFile],
      { encoding: 'utf8' },
    );
    const parsed = JSON.parse(out) as { format: { tags: Record<string, string>; duration: string } };
    const tags = parsed.format.tags;
    assert.equal(tags.title, 'Get Lucky (Drumless Edition)');
    assert.equal(tags.artist, 'Daft Punk & Pharrell Williams');
    assert.equal(tags.album_artist, 'Daft Punk');
    assert.equal(tags.album, 'Random Access Memories (Drumless Edition)');
    assert.equal(tags.genre, 'Dance');
    assert.equal(tags.track, '8/13');
    assert.equal(tags.disc, '1/1');
    assert.ok(tags.date?.startsWith('2023-11-17'));
    assert.ok(tags.iTunSMPB, 'Preserves original iTunSMPB atom');
    assert.ok(tags.iTunNORM, 'Preserves original iTunNORM atom');
    assert.equal(parsed.format.duration, '30.024000');
  } finally {
    fs.unlinkSync(outFile);
  }
});

test('tagMp3Buffer writes ID3v2.3 frames with album artist, track number, and replaces old header', () => {
  const oldId3 = new Uint8Array(20);
  oldId3[0] = 0x49;
  oldId3[1] = 0x44;
  oldId3[2] = 0x33;
  oldId3[3] = 0x03;
  oldId3[9] = 10; // sync-safe size = 10
  const audioFrames = new Uint8Array([0xff, 0xfb, 0x90, 0x64]);
  const original = new Uint8Array(oldId3.length + audioFrames.length);
  original.set(oldId3, 0);
  original.set(audioFrames, oldId3.length);

  const tagged = tagMp3Buffer(original, {
    title: 'Around the World',
    artist: 'Daft Punk',
    albumArtist: 'Daft Punk',
    album: 'Homework',
    year: '1997',
    genre: 'Dance',
    trackNumber: 7,
    totalTracks: 16,
    discNumber: 1,
    totalDiscs: 1,
    coverData: new Uint8Array([0xff, 0xd8, 0xff, 0xe0]),
  });

  assert.equal(String.fromCharCode(tagged[0], tagged[1], tagged[2]), 'ID3');
  assert.equal(tagged[3], 3); // v2.3
  const latin = new TextDecoder('latin1').decode(tagged);
  assert.ok(latin.includes('TIT2'));
  assert.ok(latin.includes('TPE1'));
  assert.ok(latin.includes('TPE2'));
  assert.ok(latin.includes('TALB'));
  assert.ok(latin.includes('TRCK'));
  assert.ok(latin.includes('TPOS'));
  assert.ok(latin.includes('TYER'));
  assert.ok(latin.includes('APIC'));
  assert.deepEqual(Array.from(tagged.slice(-4)), [0xff, 0xfb, 0x90, 0x64]);
});
