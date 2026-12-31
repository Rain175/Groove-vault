import { DEFAULT_SETTINGS, type AppSettings, type MixerDraft, type SavedArchive } from '../types/music';

const DB_NAME = 'groovevault_local_storage';
const DB_VERSION = 2;
const STORE_ZIPS = 'zip_archives';
const STORE_META = 'archive_meta';
const STORE_MIXER_AUDIO = 'mixer_audio_blobs';
const SETTINGS_KEY = 'groovevault_settings_v1';
const INDEX_CACHE_KEY = 'groovevault_library_index_v1';
const MIXER_DRAFT_KEY = 'groovevault_mixer_draft_v1';

export function createDefaultMixerDraft(): MixerDraft {
  return {
    title: '',
    albumArtist: 'Various Artists',
    year: String(new Date().getFullYear()),
    genre: 'Mix',
    coverUrl: '',
    coverDataUrl: undefined,
    isCompilation: true,
    tracks: [],
  };
}

export function loadMixerDraft(): MixerDraft {
  try {
    const raw = localStorage.getItem(MIXER_DRAFT_KEY);
    if (!raw) return createDefaultMixerDraft();
    const parsed = JSON.parse(raw) as Partial<MixerDraft>;
    return {
      ...createDefaultMixerDraft(),
      ...parsed,
      tracks: Array.isArray(parsed.tracks) ? parsed.tracks : [],
    };
  } catch {
    return createDefaultMixerDraft();
  }
}

export function saveMixerDraft(draft: MixerDraft): void {
  try {
    localStorage.setItem(MIXER_DRAFT_KEY, JSON.stringify(draft));
  } catch {
    // Non-fatal quota warning (e.g. very large uploaded cover data URL)
    try {
      const stripped: MixerDraft = { ...draft, coverDataUrl: undefined };
      localStorage.setItem(MIXER_DRAFT_KEY, JSON.stringify(stripped));
    } catch {
      // Ignore storage error
    }
  }
}

function openDatabase(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(STORE_ZIPS)) {
        db.createObjectStore(STORE_ZIPS);
      }
      if (!db.objectStoreNames.contains(STORE_META)) {
        db.createObjectStore(STORE_META, { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains(STORE_MIXER_AUDIO)) {
        db.createObjectStore(STORE_MIXER_AUDIO);
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error || new Error('Failed to open local archive database'));
  });
}

function syncIndexCache(archives: SavedArchive[]): void {
  try {
    localStorage.setItem(INDEX_CACHE_KEY, JSON.stringify(archives));
  } catch {
    // Ignore localStorage quota warnings; IndexedDB remains the authoritative store.
  }
}

export function loadSettings(): AppSettings {
  try {
    const raw = localStorage.getItem(SETTINGS_KEY);
    if (!raw) return { ...DEFAULT_SETTINGS };
    const parsed = JSON.parse(raw) as Partial<AppSettings>;
    const rawSource = parsed.apiSource as string | undefined;
    const apiSource =
      rawSource === 'kadhan-custom'
        ? 'invidious'
        : rawSource === 'piped' || rawSource === 'invidious' || rawSource === 'open-catalog'
          ? rawSource
          : DEFAULT_SETTINGS.apiSource;
    return {
      ...DEFAULT_SETTINGS,
      ...parsed,
      apiSource,
      pipedInstanceUrl:
        typeof parsed.pipedInstanceUrl === 'string' && parsed.pipedInstanceUrl.trim()
          ? parsed.pipedInstanceUrl.trim()
          : DEFAULT_SETTINGS.pipedInstanceUrl,
      pipedAutoFailover:
        typeof parsed.pipedAutoFailover === 'boolean'
          ? parsed.pipedAutoFailover
          : DEFAULT_SETTINGS.pipedAutoFailover,
      pipedFallbackToPreview:
        typeof parsed.pipedFallbackToPreview === 'boolean'
          ? parsed.pipedFallbackToPreview
          : DEFAULT_SETTINGS.pipedFallbackToPreview,
      invidiousInstanceUrl:
        typeof parsed.invidiousInstanceUrl === 'string' && parsed.invidiousInstanceUrl.trim()
          ? parsed.invidiousInstanceUrl.trim()
          : DEFAULT_SETTINGS.invidiousInstanceUrl,
      invidiousAutoFailover:
        typeof parsed.invidiousAutoFailover === 'boolean'
          ? parsed.invidiousAutoFailover
          : DEFAULT_SETTINGS.invidiousAutoFailover,
      invidiousFallbackToPreview:
        typeof parsed.invidiousFallbackToPreview === 'boolean'
          ? parsed.invidiousFallbackToPreview
          : DEFAULT_SETTINGS.invidiousFallbackToPreview,
      concurrency: Math.min(6, Math.max(1, Number(parsed.concurrency) || DEFAULT_SETTINGS.concurrency)),
      maxRetries: Math.min(5, Math.max(0, Number(parsed.maxRetries ?? DEFAULT_SETTINGS.maxRetries))),
    };
  } catch {
    return { ...DEFAULT_SETTINGS };
  }
}

export function saveSettings(settings: AppSettings): void {
  try {
    localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
  } catch {
    // Non-fatal storage error
  }
}

export async function saveArchiveToLocalStorage(archive: SavedArchive, zipBlob: Blob): Promise<void> {
  const db = await openDatabase();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction([STORE_ZIPS, STORE_META], 'readwrite');
    tx.objectStore(STORE_ZIPS).put(zipBlob, archive.id);
    tx.objectStore(STORE_META).put(archive);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error || new Error('Failed to save ZIP archive to local storage'));
  });
  db.close();
  const all = await listSavedArchives();
  syncIndexCache(all);
}

export async function listSavedArchives(): Promise<SavedArchive[]> {
  try {
    const db = await openDatabase();
    const records = await new Promise<SavedArchive[]>((resolve, reject) => {
      const tx = db.transaction(STORE_META, 'readonly');
      const req = tx.objectStore(STORE_META).getAll();
      req.onsuccess = () => resolve((req.result as SavedArchive[]) || []);
      req.onerror = () => reject(req.error || new Error('Failed to read archive index'));
    });
    db.close();
    const sorted = records.sort((a, b) => new Date(b.savedAt).getTime() - new Date(a.savedAt).getTime());
    syncIndexCache(sorted);
    return sorted;
  } catch {
    try {
      const cached = localStorage.getItem(INDEX_CACHE_KEY);
      return cached ? (JSON.parse(cached) as SavedArchive[]) : [];
    } catch {
      return [];
    }
  }
}

export async function getArchiveZipBlob(archiveId: string): Promise<Blob | null> {
  const db = await openDatabase();
  const blob = await new Promise<Blob | null>((resolve, reject) => {
    const tx = db.transaction(STORE_ZIPS, 'readonly');
    const req = tx.objectStore(STORE_ZIPS).get(archiveId);
    req.onsuccess = () => resolve((req.result as Blob) || null);
    req.onerror = () => reject(req.error || new Error('Failed to retrieve saved ZIP blob'));
  });
  db.close();
  return blob;
}

export async function deleteSavedArchive(archiveId: string): Promise<void> {
  const db = await openDatabase();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction([STORE_ZIPS, STORE_META], 'readwrite');
    tx.objectStore(STORE_ZIPS).delete(archiveId);
    tx.objectStore(STORE_META).delete(archiveId);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error || new Error('Failed to delete archive'));
  });
  db.close();
  const remaining = await listSavedArchives();
  syncIndexCache(remaining);
}

export async function clearAllSavedArchives(): Promise<void> {
  const db = await openDatabase();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction([STORE_ZIPS, STORE_META], 'readwrite');
    tx.objectStore(STORE_ZIPS).clear();
    tx.objectStore(STORE_META).clear();
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error || new Error('Failed to clear local storage'));
  });
  db.close();
  syncIndexCache([]);
}

export async function saveMixerAudioBlob(blobId: string, blob: Blob): Promise<void> {
  const db = await openDatabase();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE_MIXER_AUDIO, 'readwrite');
    tx.objectStore(STORE_MIXER_AUDIO).put(blob, blobId);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error || new Error('Failed to store uploaded audio file'));
  });
  db.close();
}

export async function getMixerAudioBlob(blobId: string): Promise<Blob | null> {
  try {
    const db = await openDatabase();
    const blob = await new Promise<Blob | null>((resolve, reject) => {
      const tx = db.transaction(STORE_MIXER_AUDIO, 'readonly');
      const req = tx.objectStore(STORE_MIXER_AUDIO).get(blobId);
      req.onsuccess = () => resolve((req.result as Blob) || null);
      req.onerror = () => reject(req.error || new Error('Failed to load uploaded audio file'));
    });
    db.close();
    return blob;
  } catch {
    return null;
  }
}

export async function deleteMixerAudioBlob(blobId: string): Promise<void> {
  try {
    const db = await openDatabase();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_MIXER_AUDIO, 'readwrite');
      tx.objectStore(STORE_MIXER_AUDIO).delete(blobId);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error || new Error('Failed to delete uploaded audio file'));
    });
    db.close();
  } catch {
    // Non-fatal cleanup error
  }
}

export async function clearMixerAudioBlobs(): Promise<void> {
  try {
    const db = await openDatabase();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_MIXER_AUDIO, 'readwrite');
      tx.objectStore(STORE_MIXER_AUDIO).clear();
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error || new Error('Failed to clear uploaded audio files'));
    });
    db.close();
  } catch {
    // Non-fatal cleanup error
  }
}

export async function estimateStorageUsage(): Promise<{ usedBytes: number; quotaBytes: number }> {
  if (typeof navigator !== 'undefined' && navigator.storage?.estimate) {
    try {
      const est = await navigator.storage.estimate();
      return {
        usedBytes: est.usage || 0,
        quotaBytes: est.quota || 0,
      };
    } catch {
      return { usedBytes: 0, quotaBytes: 0 };
    }
  }
  return { usedBytes: 0, quotaBytes: 0 };
}

