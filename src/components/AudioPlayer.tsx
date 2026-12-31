import { useEffect, useRef, useState } from 'react';
import {
  Pause,
  Play,
  SkipBack,
  SkipForward,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import type { NowPlayingTrack } from '../types/music';
import { formatDuration } from '../utils/archive';
import { getMixerAudioBlob } from '../utils/storage';
import { extractFileFromSavedArchive } from '../utils/zipDownloader';
import { AlbumCover } from './AlbumCover';

interface AudioPlayerProps {
  nowPlaying: NowPlayingTrack | null;
  onPrev: () => void;
  onNext: () => void;
  onClose: () => void;
}

export function AudioPlayer({ nowPlaying, onPrev, onNext, onClose }: AudioPlayerProps) {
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

  useEffect(() => {
    let active = true;
    setLoadError(null);
    setCurrentTime(0);
    setDuration(0);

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
            setLoadingTrack(false);
            return;
          }
        }
        if (nowPlaying.source === 'local-zip' && nowPlaying.archiveId && nowPlaying.track.zipPath) {
          const mime = nowPlaying.track.fileExtension === 'mp3' ? 'audio/mpeg' : 'audio/mp4';
          const extracted = await extractFileFromSavedArchive(
            nowPlaying.archiveId,
            nowPlaying.track.zipPath,
            mime,
          );
          if (active && extracted) {
            blobUrlRef.current = extracted;
            setResolvedUrl(extracted);
            setLoadingTrack(false);
            return;
          }
        }
        const fallbackUrl = nowPlaying.track.previewUrl || nowPlaying.track.downloadUrl || '';
        if (active) {
          if (fallbackUrl) {
            setResolvedUrl(fallbackUrl);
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
    };
  }, [nowPlaying]);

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
              {nowPlaying.track.localBlobId
                ? 'Local File'
                : nowPlaying.source === 'local-zip'
                  ? nowPlaying.track.isPreview
                    ? 'Local ZIP (30s Preview)'
                    : 'Local ZIP'
                  : nowPlaying.track.isPreview
                    ? '30s Preview'
                    : 'Audio Stream'}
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
              {isPlaying ? <Pause className="h-4 w-4 fill-current" /> : <Play className="h-4 w-4 translate-x-[1px] fill-current" />}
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
          {loadError ? <span className="text-[11px] text-[#F87171]">{loadError}</span> : null}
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
