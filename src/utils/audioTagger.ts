export interface AudioMetadataInput {
  title: string;
  artist: string;
  albumArtist: string;
  album: string;
  year?: string;
  releaseDate?: string;
  genre?: string;
  trackNumber?: number;
  totalTracks?: number;
  discNumber?: number;
  totalDiscs?: number;
  copyright?: string;
  isCompilation?: boolean;
  coverData?: Uint8Array;
  coverMimeType?: 'image/jpeg' | 'image/png';
}

const textEncoder = new TextEncoder();

function readU32(buf: Uint8Array, offset: number): number {
  return (
    ((buf[offset] << 24) >>> 0) +
    (buf[offset + 1] << 16) +
    (buf[offset + 2] << 8) +
    buf[offset + 3]
  ) >>> 0;
}

function writeU32(buf: Uint8Array, offset: number, value: number): void {
  const v = value >>> 0;
  buf[offset] = (v >>> 24) & 0xff;
  buf[offset + 1] = (v >>> 16) & 0xff;
  buf[offset + 2] = (v >>> 8) & 0xff;
  buf[offset + 3] = v & 0xff;
}

function readU64(buf: Uint8Array, offset: number): bigint {
  const high = BigInt(readU32(buf, offset));
  const low = BigInt(readU32(buf, offset + 4));
  return (high << 32n) | low;
}

function writeU64(buf: Uint8Array, offset: number, value: bigint): void {
  const high = Number((value >> 32n) & 0xffffffffn);
  const low = Number(value & 0xffffffffn);
  writeU32(buf, offset, high);
  writeU32(buf, offset + 4, low);
}

function readFourCC(buf: Uint8Array, offset: number): string {
  return String.fromCharCode(
    buf[offset],
    buf[offset + 1],
    buf[offset + 2],
    buf[offset + 3],
  );
}

function writeFourCC(buf: Uint8Array, offset: number, type: string): void {
  for (let i = 0; i < 4; i += 1) {
    buf[offset + i] = type.charCodeAt(i) & 0xff;
  }
}

function concatBytes(chunks: Uint8Array[]): Uint8Array<ArrayBuffer> {
  let total = 0;
  for (const c of chunks) total += c.length;
  const out = new Uint8Array(new ArrayBuffer(total));
  let pos = 0;
  for (const c of chunks) {
    out.set(c, pos);
    pos += c.length;
  }
  return out;
}

function makeBox(type: string, payload: Uint8Array | Uint8Array[]): Uint8Array {
  const body = Array.isArray(payload) ? concatBytes(payload) : payload;
  const out = new Uint8Array(8 + body.length);
  writeU32(out, 0, out.length);
  writeFourCC(out, 4, type);
  out.set(body, 8);
  return out;
}

function makeDataAtom(dataType: number, payload: Uint8Array): Uint8Array {
  const body = new Uint8Array(8 + payload.length);
  writeU32(body, 0, dataType);
  // Bytes 4..7 are locale (0)
  body.set(payload, 8);
  return makeBox('data', body);
}

function makeTextTag(type: string, text: string): Uint8Array {
  return makeBox(type, makeDataAtom(1, textEncoder.encode(text)));
}

function makeTrackNumberTag(trackNumber: number, totalTracks = 0): Uint8Array {
  const payload = new Uint8Array(8);
  const trk = Math.max(0, Math.min(65535, Math.floor(trackNumber)));
  const tot = Math.max(0, Math.min(65535, Math.floor(totalTracks)));
  payload[2] = (trk >>> 8) & 0xff;
  payload[3] = trk & 0xff;
  payload[4] = (tot >>> 8) & 0xff;
  payload[5] = tot & 0xff;
  return makeBox('trkn', makeDataAtom(0, payload));
}

function makeDiscNumberTag(discNumber: number, totalDiscs = 0): Uint8Array {
  const payload = new Uint8Array(6);
  const dsk = Math.max(0, Math.min(65535, Math.floor(discNumber)));
  const tot = Math.max(0, Math.min(65535, Math.floor(totalDiscs)));
  payload[2] = (dsk >>> 8) & 0xff;
  payload[3] = dsk & 0xff;
  payload[4] = (tot >>> 8) & 0xff;
  payload[5] = tot & 0xff;
  return makeBox('disk', makeDataAtom(0, payload));
}

function makeUint8Tag(type: string, value: number): Uint8Array {
  return makeBox(type, makeDataAtom(21, new Uint8Array([value & 0xff])));
}

function detectImageMime(data: Uint8Array, fallback?: 'image/jpeg' | 'image/png'): 'image/jpeg' | 'image/png' {
  if (
    data.length >= 8 &&
    data[0] === 0x89 &&
    data[1] === 0x50 &&
    data[2] === 0x4e &&
    data[3] === 0x47
  ) {
    return 'image/png';
  }
  if (data.length >= 3 && data[0] === 0xff && data[1] === 0xd8 && data[2] === 0xff) {
    return 'image/jpeg';
  }
  return fallback || 'image/jpeg';
}

function makeCoverTag(coverData: Uint8Array, mime?: 'image/jpeg' | 'image/png'): Uint8Array {
  const detected = detectImageMime(coverData, mime);
  const dataType = detected === 'image/png' ? 14 : 13;
  return makeBox('covr', makeDataAtom(dataType, coverData));
}

function makeAppleHandlerAtom(): Uint8Array {
  // ISO BMFF hdlr FullBox with handler_type='mdir', manufacturer='appl' (expected by iTunes/Apple Music)
  const payload = new Uint8Array(25);
  // version (1) + flags (3) = 0
  // pre_defined (4) = 0
  writeFourCC(payload, 8, 'mdir');
  writeFourCC(payload, 12, 'appl');
  // reserved (8) = 0, name (1) = '\0'
  return makeBox('hdlr', payload);
}

interface ParsedBox {
  type: string;
  start: number;
  end: number;
  headerSize: number;
}

function parseBoxes(buf: Uint8Array, start: number, end: number): ParsedBox[] | null {
  const boxes: ParsedBox[] = [];
  let pos = start;
  while (pos < end) {
    if (pos + 8 > end) return null;
    const rawSize = readU32(buf, pos);
    const type = readFourCC(buf, pos + 4);
    let headerSize = 8;
    let size = rawSize;

    if (rawSize === 1) {
      if (pos + 16 > end) return null;
      const ext = readU64(buf, pos + 8);
      if (ext > BigInt(Number.MAX_SAFE_INTEGER)) return null;
      size = Number(ext);
      headerSize = 16;
    } else if (rawSize === 0) {
      size = end - pos;
    }

    if (size < headerSize || pos + size > end) return null;
    boxes.push({ type, start: pos, end: pos + size, headerSize });
    pos += size;
  }
  return boxes;
}

const MANAGED_ILST_TYPES = new Set([
  '\xa9nam',
  '\xa9ART',
  'aART',
  '\xa9alb',
  '\xa9day',
  '\xa9gen',
  'trkn',
  'disk',
  'cpil',
  'cprt',
  'covr',
]);

function buildManagedIlstItems(meta: AudioMetadataInput): Uint8Array[] {
  const items: Uint8Array[] = [];
  if (meta.title) items.push(makeTextTag('\xa9nam', meta.title));
  if (meta.artist) items.push(makeTextTag('\xa9ART', meta.artist));
  if (meta.albumArtist) items.push(makeTextTag('aART', meta.albumArtist));
  if (meta.album) items.push(makeTextTag('\xa9alb', meta.album));

  const dateValue = (meta.releaseDate || '').trim()
    ? meta.releaseDate!.trim().slice(0, 10)
    : (meta.year || '').trim();
  if (dateValue && dateValue !== 'Unknown') {
    items.push(makeTextTag('\xa9day', dateValue));
  }

  if (meta.genre) items.push(makeTextTag('\xa9gen', meta.genre));
  if (meta.trackNumber && meta.trackNumber > 0) {
    items.push(makeTrackNumberTag(meta.trackNumber, meta.totalTracks || 0));
  }
  if (meta.discNumber && meta.discNumber > 0) {
    items.push(makeDiscNumberTag(meta.discNumber, meta.totalDiscs || 0));
  }
  if (meta.isCompilation) {
    items.push(makeUint8Tag('cpil', 1));
  }
  if (meta.copyright) {
    items.push(makeTextTag('cprt', meta.copyright));
  }
  if (meta.coverData && meta.coverData.length > 0) {
    items.push(makeCoverTag(meta.coverData, meta.coverMimeType));
  }
  return items;
}

const CONTAINER_TYPES = new Set(['moov', 'trak', 'mdia', 'minf', 'stbl', 'edts', 'udta', 'dinf']);

function shiftChunkOffsets(buf: Uint8Array, start: number, end: number, delta: number, minOffset: number): void {
  if (delta === 0) return;
  const boxes = parseBoxes(buf, start, end);
  if (!boxes) return;

  for (const box of boxes) {
    const bodyStart = box.start + box.headerSize;
    if (box.type === 'stco') {
      if (bodyStart + 8 <= box.end) {
        const count = readU32(buf, bodyStart + 4);
        for (let i = 0; i < count; i += 1) {
          const entryPos = bodyStart + 8 + i * 4;
          if (entryPos + 4 > box.end) break;
          const oldVal = readU32(buf, entryPos);
          if (oldVal >= minOffset) {
            writeU32(buf, entryPos, oldVal + delta);
          }
        }
      }
    } else if (box.type === 'co64') {
      if (bodyStart + 8 <= box.end) {
        const count = readU32(buf, bodyStart + 4);
        for (let i = 0; i < count; i += 1) {
          const entryPos = bodyStart + 8 + i * 8;
          if (entryPos + 8 > box.end) break;
          const oldVal = readU64(buf, entryPos);
          if (oldVal >= BigInt(minOffset)) {
            writeU64(buf, entryPos, oldVal + BigInt(delta));
          }
        }
      }
    } else if (CONTAINER_TYPES.has(box.type)) {
      shiftChunkOffsets(buf, bodyStart, box.end, delta, minOffset);
    }
  }
}

export function tagMp4Buffer(input: Uint8Array, meta: AudioMetadataInput): Uint8Array {
  const topBoxes = parseBoxes(input, 0, input.length);
  if (!topBoxes) return input;

  const moovBox = topBoxes.find((b) => b.type === 'moov');
  if (!moovBox) return input;

  const moovChildren = parseBoxes(input, moovBox.start + moovBox.headerSize, moovBox.end);
  if (!moovChildren) return input;

  const preservedMoovChildren: Uint8Array[] = [];
  const preservedUdtaChildren: Uint8Array[] = [];
  const preservedMetaChildren: Uint8Array[] = [];
  const preservedIlstChildren: Uint8Array[] = [];
  let hasHdlr = false;

  for (const child of moovChildren) {
    if (child.type !== 'udta') {
      preservedMoovChildren.push(input.slice(child.start, child.end));
      continue;
    }

    const udtaChildren = parseBoxes(input, child.start + child.headerSize, child.end);
    if (!udtaChildren) continue;

    for (const uChild of udtaChildren) {
      if (uChild.type !== 'meta') {
        preservedUdtaChildren.push(input.slice(uChild.start, uChild.end));
        continue;
      }

      const metaContentStart = uChild.start + uChild.headerSize + 4; // skip FullBox version+flags
      if (metaContentStart > uChild.end) continue;
      const metaChildren = parseBoxes(input, metaContentStart, uChild.end);
      if (!metaChildren) continue;

      for (const mChild of metaChildren) {
        if (mChild.type === 'hdlr') {
          hasHdlr = true;
          preservedMetaChildren.push(input.slice(mChild.start, mChild.end));
        } else if (mChild.type === 'ilst') {
          const ilstChildren = parseBoxes(input, mChild.start + mChild.headerSize, mChild.end);
          if (ilstChildren) {
            for (const item of ilstChildren) {
              if (!MANAGED_ILST_TYPES.has(item.type)) {
                preservedIlstChildren.push(input.slice(item.start, item.end));
              }
            }
          }
        } else {
          preservedMetaChildren.push(input.slice(mChild.start, mChild.end));
        }
      }
    }
  }

  const newIlst = makeBox('ilst', [...preservedIlstChildren, ...buildManagedIlstItems(meta)]);
  const metaHeader = new Uint8Array(4); // version=0, flags=0
  const metaParts: Uint8Array[] = [metaHeader];
  if (!hasHdlr) {
    metaParts.push(makeAppleHandlerAtom());
  }
  metaParts.push(...preservedMetaChildren, newIlst);
  const newMeta = makeBox('meta', metaParts);
  const newUdta = makeBox('udta', [...preservedUdtaChildren, newMeta]);
  const newMoov = makeBox('moov', [...preservedMoovChildren, newUdta]);

  const delta = newMoov.length - (moovBox.end - moovBox.start);
  const newTopChunks = topBoxes.map((box) =>
    box.type === 'moov' ? newMoov : input.slice(box.start, box.end),
  );
  const output = concatBytes(newTopChunks);

  // If any chunk data (mdat) appeared after moov, shift its offsets by delta.
  if (delta !== 0) {
    const updatedTop = parseBoxes(output, 0, output.length);
    const updatedMoov = updatedTop?.find((b) => b.type === 'moov');
    if (updatedMoov) {
      shiftChunkOffsets(
        output,
        updatedMoov.start + updatedMoov.headerSize,
        updatedMoov.end,
        delta,
        moovBox.end,
      );
    }
  }

  return output;
}

function encodeSyncSafe(value: number): Uint8Array {
  return new Uint8Array([
    (value >>> 21) & 0x7f,
    (value >>> 14) & 0x7f,
    (value >>> 7) & 0x7f,
    value & 0x7f,
  ]);
}

function decodeSyncSafe(buf: Uint8Array, offset: number): number {
  return (
    ((buf[offset] & 0x7f) << 21) |
    ((buf[offset + 1] & 0x7f) << 14) |
    ((buf[offset + 2] & 0x7f) << 7) |
    (buf[offset + 3] & 0x7f)
  );
}

function encodeUtf16WithBom(text: string): Uint8Array {
  // UTF-16LE with BOM (0xFF 0xFE) — universally supported by iTunes/Apple Music & Windows
  const out = new Uint8Array(2 + text.length * 2);
  out[0] = 0xff;
  out[1] = 0xfe;
  for (let i = 0; i < text.length; i += 1) {
    const code = text.charCodeAt(i);
    out[2 + i * 2] = code & 0xff;
    out[2 + i * 2 + 1] = (code >>> 8) & 0xff;
  }
  return out;
}

function makeId3v23Frame(id: string, body: Uint8Array): Uint8Array {
  const frame = new Uint8Array(10 + body.length);
  writeFourCC(frame, 0, id);
  // ID3v2.3 uses regular big-endian 32-bit frame sizes
  writeU32(frame, 4, body.length);
  // flags = 0, 0
  frame.set(body, 10);
  return frame;
}

function makeId3TextFrame(id: string, text: string): Uint8Array {
  const encoded = encodeUtf16WithBom(text);
  const body = new Uint8Array(1 + encoded.length);
  body[0] = 0x01; // UTF-16 with BOM
  body.set(encoded, 1);
  return makeId3v23Frame(id, body);
}

function makeId3ApicFrame(coverData: Uint8Array, mime?: 'image/jpeg' | 'image/png'): Uint8Array {
  const detected = detectImageMime(coverData, mime);
  const mimeBytes = textEncoder.encode(detected);
  // encoding (1 byte ISO-8859-1) + mime + '\0' + pictureType (0x03 front cover) + description '\0' + data
  const body = new Uint8Array(1 + mimeBytes.length + 1 + 1 + 1 + coverData.length);
  let pos = 0;
  body[pos++] = 0x00;
  body.set(mimeBytes, pos);
  pos += mimeBytes.length;
  body[pos++] = 0x00;
  body[pos++] = 0x03; // Front cover
  body[pos++] = 0x00; // Empty description
  body.set(coverData, pos);
  return makeId3v23Frame('APIC', body);
}

export function tagMp3Buffer(input: Uint8Array, meta: AudioMetadataInput): Uint8Array {
  // Strip existing ID3v2 header if present
  let audioStart = 0;
  if (
    input.length >= 10 &&
    input[0] === 0x49 &&
    input[1] === 0x44 &&
    input[2] === 0x33
  ) {
    const tagSize = decodeSyncSafe(input, 6);
    const flags = input[5];
    const hasFooter = (flags & 0x10) !== 0;
    const endPos = 10 + tagSize + (hasFooter ? 10 : 0);
    if (endPos <= input.length) {
      audioStart = endPos;
    }
  }

  const frames: Uint8Array[] = [];
  if (meta.title) frames.push(makeId3TextFrame('TIT2', meta.title));
  if (meta.artist) frames.push(makeId3TextFrame('TPE1', meta.artist));
  if (meta.albumArtist) frames.push(makeId3TextFrame('TPE2', meta.albumArtist));
  if (meta.album) frames.push(makeId3TextFrame('TALB', meta.album));

  if (meta.trackNumber && meta.trackNumber > 0) {
    const trck =
      meta.totalTracks && meta.totalTracks > 0
        ? `${meta.trackNumber}/${meta.totalTracks}`
        : String(meta.trackNumber);
    frames.push(makeId3TextFrame('TRCK', trck));
  }

  if (meta.discNumber && meta.discNumber > 0) {
    const tpos =
      meta.totalDiscs && meta.totalDiscs > 0
        ? `${meta.discNumber}/${meta.totalDiscs}`
        : String(meta.discNumber);
    frames.push(makeId3TextFrame('TPOS', tpos));
  }

  const yearMatch = (meta.year || meta.releaseDate || '').match(/(\d{4})/);
  if (yearMatch) {
    frames.push(makeId3TextFrame('TYER', yearMatch[1]));
  }
  if (meta.genre) frames.push(makeId3TextFrame('TCON', meta.genre));
  if (meta.copyright) frames.push(makeId3TextFrame('TCOP', meta.copyright));
  if (meta.isCompilation) frames.push(makeId3TextFrame('TCMP', '1'));
  if (meta.coverData && meta.coverData.length > 0) {
    frames.push(makeId3ApicFrame(meta.coverData, meta.coverMimeType));
  }

  const payload = concatBytes(frames);
  const header = new Uint8Array(10);
  header[0] = 0x49; // I
  header[1] = 0x44; // D
  header[2] = 0x33; // 3
  header[3] = 0x03; // v2.3
  header[4] = 0x00;
  header[5] = 0x00;
  header.set(encodeSyncSafe(payload.length), 6);

  return concatBytes([header, payload, input.slice(audioStart)]);
}

export function embedAudioMetadata(
  buffer: ArrayBuffer | Uint8Array,
  fileExtension: string,
  meta: AudioMetadataInput,
): Uint8Array {
  const bytes = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer);
  const ext = (fileExtension || '').replace(/^\./, '').toLowerCase();

  try {
    if (ext === 'm4a' || ext === 'mp4' || ext === 'm4p' || ext === 'aac' || isMp4Signature(bytes)) {
      return tagMp4Buffer(bytes, meta);
    }
    if (ext === 'mp3') {
      return tagMp3Buffer(bytes, meta);
    }
  } catch {
    return bytes;
  }
  return bytes;
}

function isMp4Signature(bytes: Uint8Array): boolean {
  return bytes.length >= 12 && readFourCC(bytes, 4) === 'ftyp';
}
