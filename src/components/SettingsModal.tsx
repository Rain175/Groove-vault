import { useEffect, useState } from 'react';
import { CheckCircle2, Loader2, Trash2, X, AlertCircle } from 'lucide-react';
import type {
  AppSettings,
  CompressionLevel,
  FolderTemplate,
  InvidiousInstanceInfo,
  PipedInstanceInfo,
} from '../types/music';
import {
  safeReadJson,
  testInvidiousInstanceDirect,
  testPipedInstanceDirect,
} from '../utils/apiClient';
import { formatBytes, validateCustomApiUrl } from '../utils/archive';
import { DEFAULT_INVIDIOUS_INSTANCES } from '../utils/invidious';
import { DEFAULT_PIPED_INSTANCES } from '../utils/piped';
import { estimateStorageUsage } from '../utils/storage';

interface SettingsModalProps {
  open: boolean;
  settings: AppSettings;
  savedArchivesCount: number;
  savedArchivesBytes: number;
  onSave: (next: AppSettings) => void;
  onClose: () => void;
  onRequestClearAll: () => void;
}

export function SettingsModal({
  open,
  settings,
  savedArchivesCount,
  savedArchivesBytes,
  onSave,
  onClose,
  onRequestClearAll,
}: SettingsModalProps) {
  const [draft, setDraft] = useState<AppSettings>(settings);
  const [urlError, setUrlError] = useState<string | null>(null);
  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState<{ ok: boolean; message: string } | null>(null);
  const [storageEst, setStorageEst] = useState<{ usedBytes: number; quotaBytes: number }>({
    usedBytes: 0,
    quotaBytes: 0,
  });
  const [pipedInstances, setPipedInstances] = useState<PipedInstanceInfo[]>(DEFAULT_PIPED_INSTANCES);
  const [invidiousInstances, setInvidiousInstances] = useState<InvidiousInstanceInfo[]>(
    DEFAULT_INVIDIOUS_INSTANCES,
  );

  useEffect(() => {
    if (!open) return;
    setDraft(settings);
    setUrlError(null);
    setTestResult(null);
    void estimateStorageUsage().then(setStorageEst);
    void fetch('/api/piped/instances')
      .then((res) => (res.ok ? safeReadJson<{ instances?: PipedInstanceInfo[] }>(res) : null))
      .then((parsed) => {
        if (parsed?.data?.instances && parsed.data.instances.length > 0) {
          setPipedInstances(parsed.data.instances);
        }
      })
      .catch(() => {
        // Keep built-in default instance list
      });
    void fetch('/api/invidious/instances')
      .then((res) => (res.ok ? safeReadJson<{ instances?: InvidiousInstanceInfo[] }>(res) : null))
      .then((parsed) => {
        if (parsed?.data?.instances && parsed.data.instances.length > 0) {
          setInvidiousInstances(parsed.data.instances);
        }
      })
      .catch(() => {
        // Keep built-in default instance list
      });

    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, settings, onClose]);

  if (!open) return null;

  const handleTestEndpoint = async () => {
    setTestResult(null);
    const targetUrl =
      draft.apiSource === 'piped' ? draft.pipedInstanceUrl : draft.invidiousInstanceUrl;
    const check = validateCustomApiUrl(targetUrl);
    if (!check.valid || !check.normalized) {
      setUrlError(check.error || 'Enter a valid URL.');
      return;
    }
    setUrlError(null);
    setTesting(true);
    try {
      const endpoint = draft.apiSource === 'piped' ? '/api/piped/test' : '/api/invidious/test';
      const res = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ baseUrl: check.normalized }),
      });
      const parsed = await safeReadJson<{ ok?: boolean; message?: string; error?: string }>(res);
      if (!parsed.isJson && res.status === 404) {
        const directResult =
          draft.apiSource === 'piped'
            ? await testPipedInstanceDirect(check.normalized)
            : await testInvidiousInstanceDirect(check.normalized);
        setTestResult(directResult);
        return;
      }
      if (draft.apiSource === 'invidious' && !parsed.data?.ok) {
        const directResult = await testInvidiousInstanceDirect(check.normalized);
        if (directResult.ok) {
          setTestResult(directResult);
          return;
        }
      }
      setTestResult({
        ok: Boolean(parsed.data?.ok),
        message:
          parsed.data?.message ||
          parsed.data?.error ||
          parsed.error ||
          'Endpoint test finished.',
      });
    } catch {
      setTestResult({ ok: false, message: 'Failed to reach server for endpoint test.' });
    } finally {
      setTesting(false);
    }
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (draft.apiSource === 'piped') {
      const check = validateCustomApiUrl(draft.pipedInstanceUrl);
      if (!check.valid || !check.normalized) {
        setUrlError(check.error || 'Enter a valid Piped API instance URL.');
        return;
      }
      onSave({ ...draft, pipedInstanceUrl: check.normalized });
    } else if (draft.apiSource === 'invidious') {
      const check = validateCustomApiUrl(draft.invidiousInstanceUrl);
      if (!check.valid || !check.normalized) {
        setUrlError(check.error || 'Enter a valid Invidious instance URL.');
        return;
      }
      onSave({ ...draft, invidiousInstanceUrl: check.normalized });
    } else {
      onSave(draft);
    }
    onClose();
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-xs"
      role="dialog"
      aria-modal="true"
      aria-labelledby="settings-modal-title"
      onClick={onClose}
    >
      <form
        onSubmit={handleSubmit}
        onClick={(e) => e.stopPropagation()}
        className="flex max-h-[88vh] w-full max-w-xl flex-col overflow-hidden rounded-2xl border border-white/10 bg-[#16191E] shadow-2xl"
      >
        <div className="flex items-center justify-between border-b border-white/8 px-6 py-4">
          <h2 id="settings-modal-title" className="text-lg font-semibold text-[#F3F4F6]">
            Source & Archive Settings
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close settings"
            className="rounded-lg p-1.5 text-[#9CA3AF] hover:bg-white/5 hover:text-[#F3F4F6]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="flex-1 space-y-6 overflow-y-auto px-6 py-5">
          {/* API Source */}
          <section className="space-y-3">
            <h3 className="text-sm font-semibold text-[#F3F4F6]">Audio &amp; Discography Source</h3>
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
              <button
                type="button"
                onClick={() => {
                  setDraft((d) => ({ ...d, apiSource: 'piped' }));
                  setUrlError(null);
                  setTestResult(null);
                }}
                className={`rounded-lg border p-3 text-left transition-colors ${
                  draft.apiSource === 'piped'
                    ? 'border-[#D99B26] bg-[#D99B26]/10'
                    : 'border-white/10 bg-[#101215] hover:border-white/20'
                }`}
              >
                <p className="text-sm font-semibold text-[#F3F4F6]">Piped Full Audio</p>
                <p className="mt-0.5 text-xs text-[#9CA3AF]">
                  Full-song streams &amp; ZIP downloads
                </p>
              </button>

              <button
                type="button"
                onClick={() => {
                  setDraft((d) => ({ ...d, apiSource: 'open-catalog' }));
                  setUrlError(null);
                  setTestResult(null);
                }}
                className={`rounded-lg border p-3 text-left transition-colors ${
                  draft.apiSource === 'open-catalog'
                    ? 'border-[#D99B26] bg-[#D99B26]/10'
                    : 'border-white/10 bg-[#101215] hover:border-white/20'
                }`}
              >
                <p className="text-sm font-semibold text-[#F3F4F6]">Open Music Catalog</p>
                <p className="mt-0.5 text-xs text-[#9CA3AF]">
                  Artwork &amp; 30s previews only
                </p>
              </button>

              <button
                type="button"
                onClick={() => {
                  setDraft((d) => ({ ...d, apiSource: 'invidious' }));
                  setUrlError(null);
                  setTestResult(null);
                }}
                className={`rounded-lg border p-3 text-left transition-colors ${
                  draft.apiSource === 'invidious'
                    ? 'border-[#D99B26] bg-[#D99B26]/10'
                    : 'border-white/10 bg-[#101215] hover:border-white/20'
                }`}
              >
                <p className="text-sm font-semibold text-[#F3F4F6]">Invidious Audio</p>
                <p className="mt-0.5 text-xs text-[#9CA3AF]">
                  Full-song streams via Invidious
                </p>
              </button>
            </div>

            {draft.apiSource === 'piped' ? (
              <div className="space-y-3 pt-1">
                <div className="space-y-1.5">
                  <label htmlFor="piped-preset-select" className="block text-xs font-medium text-[#D1D5DB]">
                    Public Piped instance preset
                  </label>
                  <select
                    id="piped-preset-select"
                    value={
                      pipedInstances.some((i) => i.apiUrl === draft.pipedInstanceUrl)
                        ? draft.pipedInstanceUrl
                        : '__custom__'
                    }
                    onChange={(e) => {
                      const val = e.target.value;
                      if (val !== '__custom__') {
                        setDraft((d) => ({ ...d, pipedInstanceUrl: val }));
                        setUrlError(null);
                        setTestResult(null);
                      }
                    }}
                    className="w-full rounded-lg border border-white/12 bg-[#101215] px-3 py-2 text-sm text-[#F3F4F6] focus:border-[#D99B26] focus:outline-none"
                  >
                    {pipedInstances.map((inst) => (
                      <option key={inst.apiUrl} value={inst.apiUrl}>
                        {inst.name} — {inst.apiUrl}
                      </option>
                    ))}
                    <option value="__custom__">Custom self-hosted Piped URL</option>
                  </select>
                </div>

                <div className="space-y-1.5">
                  <label htmlFor="piped-api-url" className="block text-xs font-medium text-[#D1D5DB]">
                    Piped API base URL
                  </label>
                  <div className="flex flex-col gap-2 sm:flex-row">
                    <input
                      id="piped-api-url"
                      type="url"
                      value={draft.pipedInstanceUrl}
                      onChange={(e) => {
                        setDraft((d) => ({ ...d, pipedInstanceUrl: e.target.value }));
                        setUrlError(null);
                        setTestResult(null);
                      }}
                      placeholder="https://pipedapi.kavin.rocks"
                      className="flex-1 rounded-lg border border-white/12 bg-[#101215] px-3 py-2 text-sm text-[#F3F4F6] placeholder-[#6B7280] focus:border-[#D99B26] focus:outline-none"
                    />
                    <button
                      type="button"
                      onClick={handleTestEndpoint}
                      disabled={testing}
                      className="inline-flex h-10 whitespace-nowrap items-center justify-center gap-1.5 rounded-lg border border-white/12 bg-[#101215] px-3.5 text-xs font-medium text-[#E5E7EB] hover:bg-white/5 disabled:opacity-50"
                    >
                      {testing ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : null}
                      <span>Test Instance</span>
                    </button>
                  </div>
                </div>

                {urlError ? <p className="text-xs text-[#F87171]">{urlError}</p> : null}
                {testResult ? (
                  <p
                    className={`flex items-center gap-1.5 text-xs ${
                      testResult.ok ? 'text-[#4ADE80]' : 'text-[#F87171]'
                    }`}
                  >
                    {testResult.ok ? (
                      <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
                    ) : (
                      <AlertCircle className="h-3.5 w-3.5 shrink-0" />
                    )}
                    <span>{testResult.message}</span>
                  </p>
                ) : null}

                <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                  <label className="flex cursor-pointer items-center gap-2.5 rounded-lg border border-white/8 bg-[#101215] px-3 py-2 text-xs text-[#E5E7EB]">
                    <input
                      type="checkbox"
                      checked={draft.pipedAutoFailover}
                      onChange={(e) =>
                        setDraft((d) => ({ ...d, pipedAutoFailover: e.target.checked }))
                      }
                      className="h-4 w-4 rounded border-white/20 bg-transparent accent-[#D99B26]"
                    />
                    <span>Auto-failover across public instances</span>
                  </label>
                  <label className="flex cursor-pointer items-center gap-2.5 rounded-lg border border-white/8 bg-[#101215] px-3 py-2 text-xs text-[#E5E7EB]">
                    <input
                      type="checkbox"
                      checked={draft.pipedFallbackToPreview}
                      onChange={(e) =>
                        setDraft((d) => ({ ...d, pipedFallbackToPreview: e.target.checked }))
                      }
                      className="h-4 w-4 rounded border-white/20 bg-transparent accent-[#D99B26]"
                    />
                    <span>Fall back to 30s preview if Piped fails</span>
                  </label>
                </div>

                <p className="text-xs leading-relaxed text-[#6B7280]">
                  Discography metadata and artwork come from the Open Music Catalog, while full-length audio streams and ZIP downloads are resolved via your Piped API instance (preferring M4A for embedded cover art &amp; iTunes tags). Public Piped instances frequently go offline or return HTTP 502/525. When fallback is enabled, downloads automatically save playable 30s catalog previews instead of empty folders. For reliable full-length songs, paste a working or self-hosted Piped URL and verify it with Test Instance.
                </p>
              </div>
            ) : draft.apiSource === 'invidious' ? (
              <div className="space-y-3 pt-1">
                <div className="space-y-1.5">
                  <label htmlFor="invidious-preset-select" className="block text-xs font-medium text-[#D1D5DB]">
                    Public Invidious instance preset
                  </label>
                  <select
                    id="invidious-preset-select"
                    value={
                      invidiousInstances.some((i) => i.apiUrl === draft.invidiousInstanceUrl)
                        ? draft.invidiousInstanceUrl
                        : '__custom__'
                    }
                    onChange={(e) => {
                      const val = e.target.value;
                      if (val !== '__custom__') {
                        setDraft((d) => ({ ...d, invidiousInstanceUrl: val }));
                        setUrlError(null);
                        setTestResult(null);
                      }
                    }}
                    className="w-full rounded-lg border border-white/12 bg-[#101215] px-3 py-2 text-sm text-[#F3F4F6] focus:border-[#D99B26] focus:outline-none"
                  >
                    {invidiousInstances.map((inst) => (
                      <option key={inst.apiUrl} value={inst.apiUrl}>
                        {inst.name} — {inst.apiUrl}
                      </option>
                    ))}
                    <option value="__custom__">Custom self-hosted Invidious URL</option>
                  </select>
                </div>

                <div className="space-y-1.5">
                  <label htmlFor="invidious-api-url" className="block text-xs font-medium text-[#D1D5DB]">
                    Invidious instance URL
                  </label>
                  <div className="flex flex-col gap-2 sm:flex-row">
                    <input
                      id="invidious-api-url"
                      type="url"
                      value={draft.invidiousInstanceUrl}
                      onChange={(e) => {
                        setDraft((d) => ({ ...d, invidiousInstanceUrl: e.target.value }));
                        setUrlError(null);
                        setTestResult(null);
                      }}
                      placeholder="https://invidious.tiekoetter.com"
                      className="flex-1 rounded-lg border border-white/12 bg-[#101215] px-3 py-2 text-sm text-[#F3F4F6] placeholder-[#6B7280] focus:border-[#D99B26] focus:outline-none"
                    />
                    <button
                      type="button"
                      onClick={handleTestEndpoint}
                      disabled={testing}
                      className="inline-flex h-10 whitespace-nowrap items-center justify-center gap-1.5 rounded-lg border border-white/12 bg-[#101215] px-3.5 text-xs font-medium text-[#E5E7EB] hover:bg-white/5 disabled:opacity-50"
                    >
                      {testing ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : null}
                      <span>Test Instance</span>
                    </button>
                  </div>
                </div>

                {urlError ? <p className="text-xs text-[#F87171]">{urlError}</p> : null}
                {testResult ? (
                  <p
                    className={`flex items-center gap-1.5 text-xs ${
                      testResult.ok ? 'text-[#4ADE80]' : 'text-[#F87171]'
                    }`}
                  >
                    {testResult.ok ? (
                      <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
                    ) : (
                      <AlertCircle className="h-3.5 w-3.5 shrink-0" />
                    )}
                    <span>{testResult.message}</span>
                  </p>
                ) : null}

                <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                  <label className="flex cursor-pointer items-center gap-2.5 rounded-lg border border-white/8 bg-[#101215] px-3 py-2 text-xs text-[#E5E7EB]">
                    <input
                      type="checkbox"
                      checked={draft.invidiousAutoFailover}
                      onChange={(e) =>
                        setDraft((d) => ({ ...d, invidiousAutoFailover: e.target.checked }))
                      }
                      className="h-4 w-4 rounded border-white/20 bg-transparent accent-[#D99B26]"
                    />
                    <span>Auto-failover across public instances</span>
                  </label>
                  <label className="flex cursor-pointer items-center gap-2.5 rounded-lg border border-white/8 bg-[#101215] px-3 py-2 text-xs text-[#E5E7EB]">
                    <input
                      type="checkbox"
                      checked={draft.invidiousFallbackToPreview}
                      onChange={(e) =>
                        setDraft((d) => ({ ...d, invidiousFallbackToPreview: e.target.checked }))
                      }
                      className="h-4 w-4 rounded border-white/20 bg-transparent accent-[#D99B26]"
                    />
                    <span>Fall back to 30s preview if Invidious fails</span>
                  </label>
                </div>

                <p className="text-xs leading-relaxed text-[#6B7280]">
                  Discography metadata and artwork come from the Open Music Catalog, while full-length audio streams and ZIP downloads are resolved via your Invidious instance (defaulting to <span className="font-mono">invidious.tiekoetter.com</span>). Public Invidious instances sometimes restrict automated/cloud requests or disable API access—try Test Instance or paste your own self-hosted URL if needed.
                </p>
              </div>
            ) : (
              <p className="text-xs leading-relaxed text-[#6B7280]">
                The built-in Open Music Catalog only supplies 30-second previews (not full songs). Switch to Piped Full Audio or Invidious Audio above, or upload your own .m4a/.mp3 files in Playlist Mixer.
              </p>
            )}
          </section>

          <div className="border-t border-white/8" />

          {/* ZIP & Folder Structure */}
          <section className="space-y-4">
            <h3 className="text-sm font-semibold text-[#F3F4F6]">ZIP Archive Organization</h3>

            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-1.5">
                <label htmlFor="folder-template" className="block text-xs font-medium text-[#9CA3AF]">
                  Album subfolder naming
                </label>
                <select
                  id="folder-template"
                  value={draft.folderTemplate}
                  onChange={(e) =>
                    setDraft((d) => ({ ...d, folderTemplate: e.target.value as FolderTemplate }))
                  }
                  className="w-full rounded-lg border border-white/12 bg-[#101215] px-3 py-2 text-sm text-[#F3F4F6] focus:border-[#D99B26] focus:outline-none"
                >
                  <option value="year-album">Year - Album Title</option>
                  <option value="index-album-year">01 - Album Title (Year)</option>
                  <option value="album-only">Album Title</option>
                </select>
              </div>

              <div className="space-y-1.5">
                <label htmlFor="compression-level" className="block text-xs font-medium text-[#9CA3AF]">
                  ZIP compression
                </label>
                <select
                  id="compression-level"
                  value={draft.compressionLevel}
                  onChange={(e) =>
                    setDraft((d) => ({ ...d, compressionLevel: e.target.value as CompressionLevel }))
                  }
                  className="w-full rounded-lg border border-white/12 bg-[#101215] px-3 py-2 text-sm text-[#F3F4F6] focus:border-[#D99B26] focus:outline-none"
                >
                  <option value="fast">Fast (Level 1)</option>
                  <option value="balanced">Balanced (Level 6)</option>
                  <option value="maximum">Maximum (Level 9)</option>
                </select>
              </div>

              <div className="space-y-1.5">
                <label htmlFor="concurrency-input" className="block text-xs font-medium text-[#9CA3AF]">
                  Parallel downloads ({draft.concurrency})
                </label>
                <input
                  id="concurrency-input"
                  type="range"
                  min={1}
                  max={6}
                  value={draft.concurrency}
                  onChange={(e) => setDraft((d) => ({ ...d, concurrency: Number(e.target.value) }))}
                  className="w-full accent-[#D99B26]"
                />
              </div>

              <div className="space-y-1.5">
                <label htmlFor="retries-input" className="block text-xs font-medium text-[#9CA3AF]">
                  Retries per file ({draft.maxRetries})
                </label>
                <input
                  id="retries-input"
                  type="range"
                  min={0}
                  max={5}
                  value={draft.maxRetries}
                  onChange={(e) => setDraft((d) => ({ ...d, maxRetries: Number(e.target.value) }))}
                  className="w-full accent-[#D99B26]"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 gap-2 pt-1 sm:grid-cols-2">
              {[
                { key: 'embedAudioTags', label: 'Embed iTunes tags & cover art' },
                { key: 'includeArtwork', label: 'Include cover.jpg in folders' },
                { key: 'includeMetadataJson', label: 'Include album & discography JSON' },
                { key: 'includeM3uPlaylist', label: 'Include tracklist.m3u playlists' },
                { key: 'autoDownloadToDisk', label: 'Also trigger browser .ZIP save' },
              ].map((item) => (
                <label
                  key={item.key}
                  className="flex cursor-pointer items-center gap-2.5 rounded-lg border border-white/8 bg-[#101215] px-3 py-2 text-xs text-[#E5E7EB]"
                >
                  <input
                    type="checkbox"
                    checked={Boolean(draft[item.key as keyof AppSettings])}
                    onChange={(e) =>
                      setDraft((d) => ({ ...d, [item.key]: e.target.checked }))
                    }
                    className="h-4 w-4 rounded border-white/20 bg-transparent accent-[#D99B26]"
                  />
                  <span>{item.label}</span>
                </label>
              ))}
            </div>
          </section>

          <div className="border-t border-white/8" />

          {/* Local Storage */}
          <section className="flex flex-wrap items-center justify-between gap-4">
            <div>
              <h3 className="text-sm font-semibold text-[#F3F4F6]">Local Storage</h3>
              <p className="mt-0.5 text-xs text-[#9CA3AF] tabular-nums">
                {savedArchivesCount} saved {savedArchivesCount === 1 ? 'archive' : 'archives'} ·{' '}
                {formatBytes(savedArchivesBytes)}
                {storageEst.quotaBytes > 0
                  ? ` of ${formatBytes(storageEst.quotaBytes)} browser quota`
                  : ''}
              </p>
            </div>
            <button
              type="button"
              onClick={onRequestClearAll}
              disabled={savedArchivesCount === 0}
              className="inline-flex whitespace-nowrap items-center gap-1.5 rounded-lg border border-[#EF4444]/35 px-3 py-2 text-xs font-medium text-[#F87171] transition-colors hover:bg-[#EF4444]/10 disabled:opacity-35"
            >
              <Trash2 className="h-3.5 w-3.5" />
              <span>Clear All Archives</span>
            </button>
          </section>
        </div>

        <div className="flex items-center justify-end gap-3 border-t border-white/8 px-6 py-4">
          <button
            type="button"
            onClick={onClose}
            className="whitespace-nowrap rounded-lg border border-white/10 px-4 py-2 text-sm font-medium text-[#E5E7EB] hover:bg-white/5"
          >
            Cancel
          </button>
          <button
            type="submit"
            className="whitespace-nowrap rounded-lg bg-[#D99B26] px-5 py-2 text-sm font-semibold text-[#0B0C0E] hover:bg-[#E5AC3D]"
          >
            Save Settings
          </button>
        </div>
      </form>
    </div>
  );
}
