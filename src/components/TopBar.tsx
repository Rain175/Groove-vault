import { Menu, SlidersHorizontal } from 'lucide-react';

interface TopBarProps {
  sectionLabel: string;
  detailLabel?: string;
  onBackDetail?: () => void;
  onOpenMobileMenu: () => void;
  onOpenSettings: () => void;
  primaryAction?: {
    label: string;
    onClick: () => void;
    disabled?: boolean;
  };
}

export function TopBar({
  sectionLabel,
  detailLabel,
  onBackDetail,
  onOpenMobileMenu,
  onOpenSettings,
  primaryAction,
}: TopBarProps) {
  return (
    <header className="sticky top-0 z-30 flex h-16 items-center justify-between gap-4 border-b border-white/8 bg-[#0B0C0E]/92 px-4 backdrop-blur-md sm:px-6 lg:px-8">
      <div className="flex min-w-0 items-center gap-3">
        <button
          type="button"
          onClick={onOpenMobileMenu}
          aria-label="Open navigation menu"
          className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg border border-white/10 text-[#E5E7EB] transition-colors hover:bg-white/5 lg:hidden focus-visible:outline-2 focus-visible:outline-[#D99B26]"
        >
          <Menu className="h-5 w-5" />
        </button>

        <nav aria-label="Breadcrumb" className="flex min-w-0 items-center gap-2 text-sm">
          {detailLabel && onBackDetail ? (
            <>
              <button
                type="button"
                onClick={onBackDetail}
                className="shrink-0 whitespace-nowrap font-medium text-[#9CA3AF] transition-colors hover:text-[#F3F4F6] focus-visible:outline-2 focus-visible:outline-[#D99B26] rounded"
              >
                {sectionLabel}
              </button>
              <span aria-hidden="true" className="text-[#4B5563]">/</span>
              <span className="truncate font-semibold text-[#F3F4F6]">{detailLabel}</span>
            </>
          ) : (
            <span className="truncate font-semibold text-[#F3F4F6]">{sectionLabel}</span>
          )}
        </nav>
      </div>

      <div className="flex shrink-0 items-center gap-3">
        {primaryAction ? (
          <button
            type="button"
            onClick={primaryAction.onClick}
            disabled={primaryAction.disabled}
            className="whitespace-nowrap shrink-0 rounded-lg bg-[#D99B26] px-4 py-2 text-sm font-semibold text-[#0B0C0E] transition-colors hover:bg-[#E5AC3D] disabled:cursor-not-allowed disabled:opacity-45 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#D99B26]"
          >
            {primaryAction.label}
          </button>
        ) : (
          <button
            type="button"
            onClick={onOpenSettings}
            className="flex whitespace-nowrap shrink-0 items-center gap-2 rounded-lg border border-white/10 px-3.5 py-2 text-sm font-medium text-[#E5E7EB] transition-colors hover:bg-white/5 focus-visible:outline-2 focus-visible:outline-[#D99B26]"
          >
            <SlidersHorizontal className="h-4 w-4 text-[#9CA3AF]" />
            <span>API Source</span>
          </button>
        )}
      </div>
    </header>
  );
}
