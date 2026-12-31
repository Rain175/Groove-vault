import { Disc3, Download, FolderArchive, ListMusic, Settings, X } from 'lucide-react';
import { formatBytes } from '../utils/archive';

export type NavSection = 'discover' | 'library' | 'mixer' | 'downloads';

interface SidebarProps {
  activeSection: NavSection;
  onSelectSection: (section: NavSection) => void;
  libraryCount: number;
  mixerCount: number;
  activeDownloadsCount: number;
  totalArchiveBytes: number;
  sourceLabel: string;
  onOpenSettings: () => void;
  mobileOpen: boolean;
  onCloseMobile: () => void;
}

export function Sidebar({
  activeSection,
  onSelectSection,
  libraryCount,
  mixerCount,
  activeDownloadsCount,
  totalArchiveBytes,
  sourceLabel,
  onOpenSettings,
  mobileOpen,
  onCloseMobile,
}: SidebarProps) {
  const navItems: Array<{
    id: NavSection;
    label: string;
    icon: typeof Disc3;
    meta?: string;
  }> = [
    { id: 'discover', label: 'Discover', icon: Disc3 },
    {
      id: 'library',
      label: 'Local Library',
      icon: FolderArchive,
      meta: libraryCount > 0 ? String(libraryCount) : undefined,
    },
    {
      id: 'mixer',
      label: 'Playlist Mixer',
      icon: ListMusic,
      meta: mixerCount > 0 ? String(mixerCount) : undefined,
    },
    {
      id: 'downloads',
      label: 'Downloads',
      icon: Download,
      meta: activeDownloadsCount > 0 ? String(activeDownloadsCount) : undefined,
    },
  ];

  const handleNav = (id: NavSection) => {
    onSelectSection(id);
    onCloseMobile();
  };

  const sidebarContent = (
    <div className="flex h-full flex-col bg-[#101215] px-4 py-5">
      <div className="flex items-center justify-between px-2 pb-6">
        <button
          type="button"
          onClick={() => handleNav('discover')}
          className="font-display text-xl font-bold tracking-tight text-[#F3F4F6] whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#D99B26] rounded"
        >
          Groove<span className="text-[#D99B26]">Vault</span>
        </button>
        <button
          type="button"
          onClick={onCloseMobile}
          aria-label="Close navigation menu"
          className="rounded-lg p-1.5 text-[#9CA3AF] hover:bg-white/5 hover:text-[#F3F4F6] lg:hidden"
        >
          <X className="h-5 w-5" />
        </button>
      </div>

      <nav aria-label="Primary navigation" className="flex flex-1 flex-col gap-1">
        {navItems.map((item) => {
          const Icon = item.icon;
          const active = activeSection === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => handleNav(item.id)}
              aria-current={active ? 'page' : undefined}
              className={`group flex min-h-[42px] w-full items-center justify-between rounded-lg px-3 py-2 text-sm font-medium transition-colors whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-[#D99B26] ${
                active
                  ? 'bg-[#D99B26]/12 text-[#F5C563]'
                  : 'text-[#9CA3AF] hover:bg-white/5 hover:text-[#F3F4F6]'
              }`}
            >
              <span className="flex items-center gap-3">
                <Icon
                  className={`h-4 w-4 shrink-0 ${
                    active ? 'text-[#D99B26]' : 'text-[#6B7280] group-hover:text-[#9CA3AF]'
                  }`}
                />
                <span>{item.label}</span>
              </span>
              {item.meta ? (
                <span
                  className={`font-mono text-xs tabular-nums ${
                    active ? 'text-[#F5C563]' : 'text-[#6B7280]'
                  }`}
                >
                  {item.meta}
                </span>
              ) : null}
            </button>
          );
        })}

        <div className="my-4 border-t border-white/8" />

        <button
          type="button"
          onClick={() => {
            onOpenSettings();
            onCloseMobile();
          }}
          className="group flex min-h-[42px] w-full items-center gap-3 rounded-lg px-3 py-2 text-sm font-medium text-[#9CA3AF] transition-colors hover:bg-white/5 hover:text-[#F3F4F6] whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-[#D99B26]"
        >
          <Settings className="h-4 w-4 shrink-0 text-[#6B7280] group-hover:text-[#9CA3AF]" />
          <span>Source & Settings</span>
        </button>
      </nav>

      <div className="mt-auto border-t border-white/8 px-2 pt-4">
        <div className="flex items-baseline justify-between gap-2 text-xs text-[#9CA3AF]">
          <span>Local Archives</span>
          <span className="font-mono tabular-nums text-[#E5E7EB]">
            {formatBytes(totalArchiveBytes)}
          </span>
        </div>
        <p className="mt-1.5 truncate text-xs text-[#6B7280]" title={sourceLabel}>
          Source: {sourceLabel}
        </p>
      </div>
    </div>
  );

  return (
    <>
      <aside className="hidden w-[248px] shrink-0 border-r border-white/8 lg:block">
        <div className="sticky top-0 h-screen">{sidebarContent}</div>
      </aside>

      {mobileOpen ? (
        <div className="fixed inset-0 z-40 lg:hidden" role="dialog" aria-modal="true" aria-label="Navigation menu">
          <div className="fixed inset-0 bg-black/70" onClick={onCloseMobile} />
          <aside className="fixed inset-y-0 left-0 w-[264px] border-r border-white/10 shadow-2xl">
            {sidebarContent}
          </aside>
        </div>
      ) : null}
    </>
  );
}
