import { useEffect, useRef, useState } from 'react';
import {
  Loader2,
  Pause,
  Play,
  SkipBack,
  SkipForward,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import type { AppSettings, NowPlayingTrack } from '../types/music';
import {
  resolveInvidiousAudioDirect,
  resolvePipedAudioDirect,
  safeReadJson,
} from '../utils/apiClient';
import { formatDuration } from '../utils/archive';
import { getMixerAudioBlob } from '../utils/storage';
import { extractFileFromSavedArchive } from '../utils/zipDownloader';
import { AlbumCover } from './AlbumCover';

interface AudioPlayerProps {
  nowPlaying: NowPlayingTrack | null;
  settings: AppSettings;
  onPrev: () => void;
  onNext: () => void;
  onClose: () => void;
}

export function AudioPlayer({ nowPlaying, settings, onPrev, onNext, onClose }: AudioPlayerProps) {
  const audioRef = useRef<HTMLAudioElement>(null);
  const blobUrlRef = useRef<string | null>(null);
  const [resolvedUrl, setResolvedUrl] = useState<string>('');
  const [isPlaying, setIsPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [volume, setVolume] = useState(0.8);
  const [muted, setMuted] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [loadingTrack, setLoadingTrack] = useState(false);
  const [streamLabel, setStreamLabel] = useState<string>('');
  const [previewFallbackUrl, setPreviewFallbackUrl] = useState<string>('');
  const [manualPreviewUrl, setManualPreviewUrl] = useState<string>('');
  const [fallbackProviderLabel, setFallbackProviderLabel] = useState<string>('Piped');

  useEffect(() => {
    let active = true;
    const controller = new AbortController();
    setLoadError(null);
    setCurrentTime(0);
    setDuration(0);
    setStreamLabel('');
    setPreviewFallbackUrl('');
    setManualPreviewUrl('');
    setFallbackProviderLabel('Piped');

    if (blobUrlRef.current) {
      URL.revokeObjectURL(blobUrlRef.current);
      blobUrlRef.current = null;
    }

    if (!nowPlaying) {
      setResolvedUrl('');
      setIsPlaying(false);
      return;
    }

    const loadAudio = async () => {
      setLoadingTrack(true);
      try {
        if (nowPlaying.track.localBlobId) {
          const localBlob = await getMixerAudioBlob(nowPlaying.track.localBlobId);
          if (active && localBlob) {
            const objectUrl = URL.createObjectURL(localBlob);
            blobUrlRef.current = objectUrl;
            setResolvedUrl(objectUrl);
            setStreamLabel('Local File');
            setLoadingTrack(false);
            return;
          }
        }
        if (nowPlaying.source === 'local-zip' && nowPlaying.archiveId && nowPlaying.track.zipPath) {
          const mime =
            nowPlaying.track.fileExtension === 'mp3'
              ? 'audio/mpeg'
              : nowPlaying.track.fileExtension === 'webm'
                ? 'audio/webm'
                : 'audio/mp4';
          const extracted = await extractFileFromSavedArchive(
            nowPlaying.archiveId,
            nowPlaying.track.zipPath,
            mime,
          );
          if (active && extracted) {
            blobUrlRef.current = extracted;
            setResolvedUrl(extracted);
            setStreamLabel(
              nowPlaying.track.isPreview
                ? 'Local ZIP (30s Preview)'
                : nowPlaying.track.sourceType === 'piped' ||
                    nowPlaying.track.sourceType === 'invidious'
                  ? 'Local ZIP (Full)'
                  : 'Local ZIP',
            );
            setLoadingTrack(false);
            return;
          }
        }

        const directPreview =
          nowPlaying.track.previewUrl &&
          !nowPlaying.track.previewUrl.startsWith('/api/piped/') &&
          !nowPlaying.track.previewUrl.startsWith('/api/invidious/')
            ? nowPlaying.track.previewUrl
            : '';

        const shouldUseInvidious =
          Boolean(nowPlaying.track.invidiousVideoId) ||
          (!nowPlaying.track.pipedVideoId && settings.apiSource === 'invidious');
        const shouldUsePiped =
          !shouldUseInvidious &&
          (Boolean(nowPlaying.track.pipedVideoId) || settings.apiSource === 'piped');

        if (shouldUseInvidious || shouldUsePiped) {
          const isInvidious = shouldUseInvidious;
          const providerLabel = isInvidious ? 'Invidious' : 'Piped';
          const videoId = isInvidious
            ? nowPlaying.track.invidiousVideoId
            : nowPlaying.track.pipedVideoId;
          const instanceUrl = isInvidious
            ? settings.invidiousInstanceUrl
            : settings.pipedInstanceUrl;
          const autoFailover = isInvidious
            ? settings.invidiousAutoFailover
            : settings.pipedAutoFailover;
          const fallbackToPreview = isInvidious
            ? settings.invidiousFallbackToPreview
            : settings.pipedFallbackToPreview;

          setFallbackProviderLabel(providerLabel);
          setStreamLabel(`Resolving via ${providerLabel}...`);
          const params = new URLSearchParams();
          if (videoId) {
            params.set('videoId', videoId);
          } else {
            params.set('artist', nowPlaying.track.artistName || nowPlaying.album.artistName || '');
            params.set('title', nowPlaying.track.title);
            if (nowPlaying.track.durationMs > 0) {
              params.set('durationMs', String(Math.round(nowPlaying.track.durationMs)));
            }
          }
          if (instanceUrl.trim()) {
            params.set('instance', instanceUrl.trim());
          }
          params.set('failover', autoFailover ? '1' : '0');

          const resolveEndpoint = isInvidious ? '/api/invidious/resolve' : '/api/piped/resolve';

          try {
            const res = await fetch(`${resolveEndpoint}?${params.toString()}`, {
              signal: controller.signal,
            });
            const parsed = await safeReadJson<{
              ok?: boolean;
              proxyUrl?: string;
              quality?: string;
              videoId?: string;
              error?: string;
            }>(res);
            if (!parsed.ok || !parsed.data?.proxyUrl) {
              const shouldTryDirect =
                (!parsed.isJson && res.status === 404) ||
                (isInvidious && (res.status === 403 || res.status === 502));
              if (shouldTryDirect) {
                const direct = isInvidious
                  ? await resolveInvidiousAudioDirect({
                      artist: nowPlaying.track.artistName || nowPlaying.album.artistName || '',
                      title: nowPlaying.track.title,
                      durationMs: nowPlaying.track.durationMs,
                      videoId,
                      instanceUrl,
                      autoFailover,
                      signal: controller.signal,
                    })
                  : await resolvePipedAudioDirect({
                      artist: nowPlaying.track.artistName || nowPlaying.album.artistName || '',
                      title: nowPlaying.track.title,
                      durationMs: nowPlaying.track.durationMs,
                      videoId,
                      instanceUrl,
                      autoFailover,
                      signal: controller.signal,
                    });
                if (active) {
                  setPreviewFallbackUrl(fallbackToPreview ? directPreview : '');
                  setManualPreviewUrl(directPreview);
                  setResolvedUrl(direct.streamUrl);
                  setStreamLabel(
                    direct.quality
                      ? `Full Audio · ${direct.quality} (${providerLabel})`
                      : `Full Audio (${providerLabel})`,
                  );
                }
                return;
              }
              throw new Error(parsed.error || `${providerLabel} resolve failed (${res.status}).`);
            }
            if (active) {
              setPreviewFallbackUrl(fallbackToPreview ? directPreview : '');
              setManualPreviewUrl(directPreview);
              setResolvedUrl(parsed.data.proxyUrl);
              setStreamLabel(
                parsed.data.quality
                  ? `Full Audio · ${parsed.data.quality} (${providerLabel})`
                  : `Full Audio (${providerLabel})`,
              );
            }
            return;
          } catch (err) {
            if (err instanceof DOMException && err.name === 'AbortError') return;
            if (active) {
              if (fallbackToPreview && directPreview) {
                setResolvedUrl(directPreview);
                setStreamLabel(`30s Preview (${providerLabel} unavailable)`);
              } else {
                setResolvedUrl('');
                setStreamLabel(`${providerLabel} unavailable`);
                setManualPreviewUrl(directPreview);
                setLoadError(
                  err instanceof Error
                    ? err.message
                    : `Could not load full audio via ${providerLabel}. Try another instance in Settings.`,
                );
              }
            }
            return;
          }
        }

        const fallbackUrl = nowPlaying.track.previewUrl || nowPlaying.track.downloadUrl || '';
        if (active) {
          if (fallbackUrl) {
            setResolvedUrl(fallbackUrl);
            setStreamLabel(nowPlaying.track.isPreview ? '30s Preview' : 'Audio Stream');
          } else {
            setResolvedUrl('');
            setLoadError('No audio stream available for this track.');
          }
        }
      } catch {
        if (active) {
          setLoadError('Unable to extract audio from saved archive.');
        }
      } finally {
        if (active) setLoadingTrack(false);
      }
    };

    void loadAudio();

    return () => {
      active = false;
      controller.abort();
    };
  }, [
    nowPlaying,
    settings.apiSource,
    settings.pipedInstanceUrl,
    settings.pipedAutoFailover,
    settings.pipedFallbackToPreview,
    settings.invidiousInstanceUrl,
    settings.invidiousAutoFailover,
    settings.invidiousFallbackToPreview,
  ]);

  useEffect(() => {
    const el = audioRef.current;
    if (!el || !resolvedUrl) return;
    el.volume = muted ? 0 : volume;
    const playPromise = el.play();
    if (playPromise && typeof playPromise.then === 'function') {
      playPromise
        .then(() => setIsPlaying(true))
        .catch(() => setIsPlaying(false));
    }
  }, [resolvedUrl]);

  useEffect(() => {
    if (audioRef.current) {
      audioRef.current.volume = muted ? 0 : volume;
    }
  }, [volume, muted]);

  useEffect(() => {
    return () => {
      if (blobUrlRef.current) {
        URL.revokeObjectURL(blobUrlRef.current);
      }
    };
  }, []);

  if (!nowPlaying) return null;

  const togglePlay = () => {
    const el = audioRef.current;
    if (!el || !resolvedUrl) return;
    if (el.paused) {
      void el.play().then(() => setIsPlaying(true));
    } else {
      el.pause();
      setIsPlaying(false);
    }
  };

  const handleSeek = (value: number) => {
    const el = audioRef.current;
    if (!el || !Number.isFinite(value)) return;
    el.currentTime = value;
    setCurrentTime(value);
  };

  const effectiveDuration = duration || (nowPlaying.track.durationMs || 0) / 1000;
  const canPrev = nowPlaying.queueIndex > 0;
  const canNext = nowPlaying.queueIndex < nowPlaying.queue.length - 1;

  return (
    <div
      className="fixed inset-x-0 bottom-0 z-30 border-t border-white/10 bg-[#101215]/96 px-4 py-2.5 backdrop-blur-md sm:px-6"
      role="region"
      aria-label="Audio player"
    >
      <audio
        ref={audioRef}
        src={resolvedUrl || undefined}
        onTimeUpdate={(e) => setCurrentTime(e.currentTarget.currentTime)}
        onLoadedMetadata={(e) => setDuration(e.currentTarget.duration || 0)}
        onPlay={() => setIsPlaying(true)}
        onPause={() => setIsPlaying(false)}
        onEnded={() => {
          if (canNext) onNext();
          else setIsPlaying(false);
        }}
        onError={() => {
          if (previewFallbackUrl && resolvedUrl !== previewFallbackUrl) {
            setResolvedUrl(previewFallbackUrl);
            setPreviewFallbackUrl('');
            setStreamLabel(`30s Preview (${fallbackProviderLabel} unavailable)`);
            return;
          }
          setIsPlaying(false);
          setLoadError('Playback unavailable for this audio source.');
        }}
      />

      <div className="mx-auto flex max-w-[1440px] items-center gap-4">
        <div className="flex min-w-0 flex-1 items-center gap-3">
          <AlbumCover
            src={nowPlaying.album.artworkUrl}
            alt={nowPlaying.album.title}
            className="h-11 w-11 shrink-0 rounded-md border border-white/10"
          />
          <div className="min-w-0">
            <p className="truncate text-sm font-semibold text-[#F3F4F6]">
              {nowPlaying.track.title}
            </p>
            <p className="truncate text-xs text-[#9CA3AF]">
              {nowPlaying.track.artistName}
              <span aria-hidden="true"> · </span>
              {streamLabel ||
                (nowPlaying.track.localBlobId
                  ? 'Local File'
                  : nowPlaying.source === 'local-zip'
                    ? nowPlaying.track.isPreview
                      ? 'Local ZIP (30s Preview)'
                      : 'Local ZIP'
                    : nowPlaying.track.isPreview
                      ? '30s Preview'
                      : 'Audio Stream')}
            </p>
          </div>
        </div>

        <div className="flex shrink-0 flex-col items-center gap-1 sm:w-[42%] sm:max-w-md">
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onPrev}
              disabled={!canPrev}
              aria-label="Previous track"
              className="rounded-lg p-1.5 text-[#D1D5DB] transition-colors hover:bg-white/5 disabled:opacity-30 focus-visible:outline-2 focus-visible:outline-[#D99B26]"
            >
              <SkipBack className="h-4 w-4" />
            </button>
            <button
              type="button"
              onClick={togglePlay}
              disabled={loadingTrack || !resolvedUrl}
              aria-label={isPlaying ? 'Pause' : 'Play'}
              className="flex h-9 w-9 items-center justify-center rounded-full bg-[#D99B26] text-[#0B0C0E] transition-colors hover:bg-[#E5AC3D] disabled:opacity-45 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#D99B26]"
            >
              {loadingTrack ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : isPlaying ? (
                <Pause className="h-4 w-4 fill-current" />
              ) : (
                <Play className="h-4 w-4 translate-x-[1px] fill-current" />
              )}
            </button>
            <button
              type="button"
              onClick={onNext}
              disabled={!canNext}
              aria-label="Next track"
              className="rounded-lg p-1.5 text-[#D1D5DB] transition-colors hover:bg-white/5 disabled:opacity-30 focus-visible:outline-2 focus-visible:outline-[#D99B26]"
            >
              <SkipForward className="h-4 w-4" />
            </button>
          </div>

          <div className="hidden w-full items-center gap-2 sm:flex">
            <span className="w-9 text-right font-mono text-[11px] tabular-nums text-[#9CA3AF]">
              {formatDuration(currentTime * 1000)}
            </span>
            <input
              type="range"
              aria-label="Seek track position"
              min={0}
              max={effectiveDuration || 30}
              step={0.25}
              value={Math.min(currentTime, effectiveDuration || 30)}
              onChange={(e) => handleSeek(Number(e.target.value))}
              className="h-1 flex-1 cursor-pointer appearance-none rounded-full bg-white/15 accent-[#D99B26]"
            />
            <span className="w-9 font-mono text-[11px] tabular-nums text-[#9CA3AF]">
              {formatDuration(effectiveDuration * 1000)}
            </span>
          </div>
          {loadError ? (
            <div className="flex flex-wrap items-center justify-center gap-2 text-[11px]">
              <span className="max-w-md truncate text-[#F87171]" title={loadError}>
                {loadError}
              </span>
              {manualPreviewUrl && resolvedUrl !== manualPreviewUrl ? (
                <button
                  type="button"
                  onClick={() => {
                    setLoadError(null);
                    setResolvedUrl(manualPreviewUrl);
                    setStreamLabel(`30s Preview (${fallbackProviderLabel} unavailable)`);
                  }}
                  className="whitespace-nowrap rounded border border-[#D99B26]/50 bg-[#D99B26]/15 px-2 py-0.5 font-medium text-[#F5C563] transition-colors hover:bg-[#D99B26]/25"
                >
                  Play 30s Preview
                </button>
              ) : null}
            </div>
          ) : null}
        </div>

        <div className="flex flex-1 items-center justify-end gap-2">
          <div className="hidden items-center gap-2 md:flex">
            <button
              type="button"
              onClick={() => setMuted((prev) => !prev)}
              aria-label={muted ? 'Unmute audio' : 'Mute audio'}
              className="rounded-lg p-1.5 text-[#9CA3AF] hover:bg-white/5 hover:text-[#F3F4F6]"
            >
              {muted || volume === 0 ? <VolumeX className="h-4 w-4" /> : <Volume2 className="h-4 w-4" />}
            </button>
            <input
              type="range"
              aria-label="Volume"
              min={0}
              max={1}
              step={0.02}
              value={muted ? 0 : volume}
              onChange={(e) => {
                setVolume(Number(e.target.value));
                if (muted) setMuted(false);
              }}
              className="h-1 w-20 cursor-pointer appearance-none rounded-full bg-white/15 accent-[#D99B26]"
            />
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close audio player"
            className="rounded-lg p-2 text-[#9CA3AF] transition-colors hover:bg-white/5 hover:text-[#F3F4F6] focus-visible:outline-2 focus-visible:outline-[#D99B26]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      </div>
    </div>
  );
}
