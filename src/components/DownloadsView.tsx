import { useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Download,
  FolderArchive,
  Loader2,
  RotateCcw,
  X,
} from 'lucide-react';
import type { DownloadJob } from '../types/music';
import { formatBytes } from '../utils/archive';
import { AlbumCover } from './AlbumCover';

interface DownloadsViewProps {
  jobs: DownloadJob[];
  onCancelJob: (jobId: string) => void;
  onRetryJob: (job: DownloadJob) => void;
  onRetryWithPreviews: (job: DownloadJob) => void;
  onRemoveJob: (jobId: string) => void;
  onOpenArchive: (archiveId: string) => void;
  onDownloadArchiveById: (archiveId: string) => void;
  onClearFinished: () => void;
  onGoDiscover: () => void;
  onOpenSettings: () => void;
}

export function DownloadsView({
  jobs,
  onCancelJob,
  onRetryJob,
  onRetryWithPreviews,
  onRemoveJob,
  onOpenArchive,
  onDownloadArchiveById,
  onClearFinished,
  onGoDiscover,
  onOpenSettings,
}: DownloadsViewProps) {
  const [logOverrides, setLogOverrides] = useState<Record<string, boolean>>({});
  const hasFinished = jobs.some(
    (j) => j.status === 'completed' || j.status === 'failed' || j.status === 'cancelled',
  );

  if (jobs.length === 0) {
    return (
      <div className="mx-auto max-w-xl rounded-2xl border border-white/8 bg-[#101215] px-6 py-14 text-center">
        <Download className="mx-auto h-8 w-8 text-[#6B7280]" />
        <h1 className="mt-4 font-display text-2xl font-bold text-[#F3F4F6]">No downloads yet</h1>
        <p className="mt-2 text-sm text-[#9CA3AF]">
          Select albums from any artist discography to compress them into a local ZIP archive with organized subfolders.
        </p>
        <button
          type="button"
          onClick={onGoDiscover}
          className="mt-6 rounded-lg bg-[#D99B26] px-5 py-2.5 text-sm font-semibold text-[#0B0C0E] transition-colors hover:bg-[#E5AC3D]"
        >
          Discover Artists
        </button>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4 border-b border-white/8 pb-5">
        <div>
          <h1 className="font-display text-3xl font-bold tracking-tight text-[#F3F4F6]">
            Downloads
          </h1>
          <p className="mt-1 text-sm text-[#9CA3AF] tabular-nums">
            {jobs.length} {jobs.length === 1 ? 'archive job' : 'archive jobs'}
          </p>
        </div>

        {hasFinished ? (
          <button
            type="button"
            onClick={onClearFinished}
            className="whitespace-nowrap rounded-lg border border-white/10 px-3.5 py-2 text-xs font-medium text-[#E5E7EB] transition-colors hover:bg-white/5"
          >
            Clear completed
          </button>
        ) : null}
      </div>

      <div className="space-y-4">
        {jobs.map((job) => {
          const active =
            job.status === 'queued' ||
            job.status === 'downloading' ||
            job.status === 'compressing' ||
            job.status === 'saving';
          const hasAudioFailures = (job.audioFailedCount ?? 0) > 0;
          const usedFallback = Boolean(job.usedPreviewFallback || (job.previewFallbackCount ?? 0) > 0);
          const isWarningComplete = job.status === 'completed' && (hasAudioFailures || usedFallback);
          const defaultLogsOpen = job.status === 'failed' || hasAudioFailures;
          const logsOpen = logOverrides[job.id] ?? defaultLogsOpen;
          const audioTotal = job.audioTotalCount ?? 0;
          const audioSaved = job.audioSavedCount ?? 0;

          return (
            <article
              key={job.id}
              className="rounded-xl border border-white/8 bg-[#101215] p-4 sm:p-5"
            >
              <div className="flex flex-col gap-4 sm:flex-row sm:items-start">
                <AlbumCover
                  src={job.albums.find((a) => a.artworkUrl)?.artworkUrl || job.artist.artworkUrl}
                  alt={job.artist.name}
                  className="h-14 w-14 shrink-0 rounded-lg border border-white/10"
                />

                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="min-w-0">
                      <h2 className="truncate text-base font-semibold text-[#F3F4F6]">
                        {job.zipFileName}
                      </h2>
                      <p className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-[#9CA3AF]">
                        <span className="inline-flex items-center gap-1.5 font-medium">
                          {job.status === 'completed' ? (
                            isWarningComplete ? (
                              <>
                                <AlertCircle className="h-3.5 w-3.5 text-[#D99B26]" />
                                <span className="text-[#F5C563]">
                                  {hasAudioFailures
                                    ? 'Saved (partial)'
                                    : 'Saved (30s previews)'}
                                </span>
                              </>
                            ) : (
                              <>
                                <CheckCircle2 className="h-3.5 w-3.5 text-[#22C55E]" />
                                <span className="text-[#4ADE80]">Saved</span>
                              </>
                            )
                          ) : job.status === 'failed' || job.status === 'cancelled' ? (
                            <>
                              <AlertCircle className="h-3.5 w-3.5 text-[#EF4444]" />
                              <span className="text-[#F87171]">
                                {job.status === 'cancelled' ? 'Cancelled' : 'Failed'}
                              </span>
                            </>
                          ) : (
                            <>
                              <Loader2 className="h-3.5 w-3.5 animate-spin text-[#D99B26]" />
                              <span className="text-[#F5C563]">{job.phaseLabel}</span>
                            </>
                          )}
                        </span>
                        {audioTotal > 0 ? (
                          <>
                            <span aria-hidden="true">·</span>
                            <span
                              className={`tabular-nums ${
                                audioSaved === 0 && !active
                                  ? 'text-[#F87171]'
                                  : hasAudioFailures
                                    ? 'text-[#F5C563]'
                                    : ''
                              }`}
                            >
                              {audioSaved}/{audioTotal} audio
                            </span>
                          </>
                        ) : null}
                        <span aria-hidden="true">·</span>
                        <span className="tabular-nums">
                          {job.completedFiles}/{job.totalFiles} files
                        </span>
                        {job.failedFiles > 0 ? (
                          <>
                            <span aria-hidden="true">·</span>
                            <span className="tabular-nums text-[#F87171]">
                              {job.failedFiles} skipped
                            </span>
                          </>
                        ) : null}
                        {job.retriedFiles > 0 ? (
                          <>
                            <span aria-hidden="true">·</span>
                            <span className="tabular-nums text-[#F5C563]">
                              {job.retriedFiles} {job.retriedFiles === 1 ? 'retry' : 'retries'}
                            </span>
                          </>
                        ) : null}
                        {job.zipSizeBytes > 0 ? (
                          <>
                            <span aria-hidden="true">·</span>
                            <span className="font-mono tabular-nums text-[#E5E7EB]">
                              {formatBytes(job.zipSizeBytes)}
                            </span>
                          </>
                        ) : job.bytesDownloaded > 0 ? (
                          <>
                            <span aria-hidden="true">·</span>
                            <span className="font-mono tabular-nums">
                              {formatBytes(job.bytesDownloaded)}
                            </span>
                          </>
                        ) : null}
                      </p>
                    </div>

                    <span className="font-mono text-sm font-medium tabular-nums text-[#E5E7EB]">
                      {job.overallPercent}%
                    </span>
                  </div>

                  {/* Progress Bar */}
                  <div className="mt-3 h-1.5 w-full overflow-hidden rounded-full bg-white/8">
                    <div
                      className={`h-full transition-all duration-200 ${
                        job.status === 'completed'
                          ? isWarningComplete
                            ? 'bg-[#D99B26]'
                            : 'bg-[#22C55E]'
                          : job.status === 'failed' || job.status === 'cancelled'
                            ? 'bg-[#EF4444]'
                            : 'bg-[#D99B26]'
                      }`}
                      style={{ width: `${Math.min(100, Math.max(0, job.overallPercent))}%` }}
                    />
                  </div>

                  {active && job.currentFile ? (
                    <p className="mt-2 truncate font-mono text-[11px] text-[#6B7280]">
                      {job.currentFile}
                    </p>
                  ) : null}

                  {job.errorMessage ? (
                    <p
                      className={`mt-2 text-xs leading-relaxed ${
                        isWarningComplete ? 'text-[#F5C563]' : 'text-[#F87171]'
                      }`}
                    >
                      {job.errorMessage}
                    </p>
                  ) : null}

                  <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
                    <div className="flex flex-wrap items-center gap-2">
                      {job.status === 'completed' && job.archiveId ? (
                        <>
                          <button
                            type="button"
                            onClick={() => onOpenArchive(job.archiveId!)}
                            className="inline-flex whitespace-nowrap items-center gap-1.5 rounded-lg bg-[#D99B26] px-3.5 py-1.5 text-xs font-semibold text-[#0B0C0E] transition-colors hover:bg-[#E5AC3D]"
                          >
                            <FolderArchive className="h-3.5 w-3.5" />
                            <span>Open in Library</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => onDownloadArchiveById(job.archiveId!)}
                            className="inline-flex whitespace-nowrap items-center gap-1.5 rounded-lg border border-white/10 px-3.5 py-1.5 text-xs font-medium text-[#E5E7EB] transition-colors hover:bg-white/5"
                          >
                            <Download className="h-3.5 w-3.5" />
                            <span>Save .ZIP</span>
                          </button>
                          {usedFallback ? (
                            <button
                              type="button"
                              onClick={onOpenSettings}
                              className="inline-flex whitespace-nowrap items-center gap-1.5 rounded-lg border border-white/10 px-3 py-1.5 text-xs font-medium text-[#9CA3AF] transition-colors hover:bg-white/5 hover:text-[#F3F4F6]"
                            >
                              <span>Configure Piped</span>
                            </button>
                          ) : null}
                        </>
                      ) : active ? (
                        <button
                          type="button"
                          onClick={() => onCancelJob(job.id)}
                          className="inline-flex whitespace-nowrap items-center gap-1.5 rounded-lg border border-white/10 px-3.5 py-1.5 text-xs font-medium text-[#E5E7EB] transition-colors hover:border-[#EF4444]/50 hover:text-[#F87171]"
                        >
                          <X className="h-3.5 w-3.5" />
                          <span>Cancel</span>
                        </button>
                      ) : (
                        <>
                          {job.canRetryWithPreviews ? (
                            <button
                              type="button"
                              onClick={() => onRetryWithPreviews(job)}
                              className="inline-flex whitespace-nowrap items-center gap-1.5 rounded-lg bg-[#D99B26] px-3.5 py-1.5 text-xs font-semibold text-[#0B0C0E] transition-colors hover:bg-[#E5AC3D]"
                            >
                              <Download className="h-3.5 w-3.5" />
                              <span>Download 30s Previews</span>
                            </button>
                          ) : null}
                          <button
                            type="button"
                            onClick={() => onRetryJob(job)}
                            className="inline-flex whitespace-nowrap items-center gap-1.5 rounded-lg border border-white/10 px-3.5 py-1.5 text-xs font-medium text-[#E5E7EB] transition-colors hover:bg-white/5"
                          >
                            <RotateCcw className="h-3.5 w-3.5" />
                            <span>Retry</span>
                          </button>
                          <button
                            type="button"
                            onClick={onOpenSettings}
                            className="inline-flex whitespace-nowrap items-center gap-1.5 rounded-lg border border-white/10 px-3 py-1.5 text-xs font-medium text-[#9CA3AF] transition-colors hover:bg-white/5 hover:text-[#F3F4F6]"
                          >
                            <span>Settings</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => onRemoveJob(job.id)}
                            className="inline-flex whitespace-nowrap items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-medium text-[#9CA3AF] hover:text-[#F3F4F6]"
                          >
                            Remove
                          </button>
                        </>
                      )}
                    </div>

                    {job.logs.length > 0 ? (
                      <button
                        type="button"
                        onClick={() =>
                          setLogOverrides((prev) => ({ ...prev, [job.id]: !logsOpen }))
                        }
                        aria-expanded={logsOpen}
                        className="inline-flex items-center gap-1 text-xs font-medium text-[#9CA3AF] hover:text-[#F3F4F6]"
                      >
                        <span>Activity ({job.logs.length})</span>
                        {logsOpen ? (
                          <ChevronUp className="h-3.5 w-3.5" />
                        ) : (
                          <ChevronDown className="h-3.5 w-3.5" />
                        )}
                      </button>
                    ) : null}
                  </div>

                  {logsOpen ? (
                    <div className="mt-3 max-h-40 overflow-y-auto rounded-lg border border-white/8 bg-[#0B0C0E] p-3 font-mono text-[11px] leading-relaxed">
                      {job.logs.map((entry, idx) => (
                        <div
                          key={`${idx}-${entry.timestamp}`}
                          className={
                            entry.level === 'error'
                              ? 'text-[#F87171]'
                              : entry.level === 'retry'
                                ? 'text-[#F5C563]'
                                : entry.level === 'done'
                                  ? 'text-[#4ADE80]'
                                  : 'text-[#9CA3AF]'
                          }
                        >
                          {entry.message}
                        </div>
                      ))}
                    </div>
                  ) : null}
                </div>
              </div>
            </article>
          );
        })}
      </div>
    </div>
  );
}
