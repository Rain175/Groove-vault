import { useState } from 'react';
import { ChevronDown, ChevronRight, FileAudio, FileJson, FileText, Folder, FolderOpen, Image as ImageIcon } from 'lucide-react';
import type { ArchiveTreeNode } from '../types/music';

interface FolderTreePreviewProps {
  root: ArchiveTreeNode;
  defaultExpandedCount?: number;
}

export function FolderTreePreview({ root, defaultExpandedCount = 2 }: FolderTreePreviewProps) {
  const initialExpanded = new Set<string>([root.path]);
  (root.children || [])
    .filter((c) => c.type === 'folder')
    .slice(0, defaultExpandedCount)
    .forEach((c) => initialExpanded.add(c.path));

  const [expanded, setExpanded] = useState<Set<string>>(initialExpanded);

  const toggle = (path: string) => {
    setExpanded((prev) => {
      const next = new Set(prev);
      if (next.has(path)) next.delete(path);
      else next.add(path);
      return next;
    });
  };

  const renderNode = (node: ArchiveTreeNode, depth: number) => {
    const isFolder = node.type === 'folder';
    const isOpen = expanded.has(node.path);

    if (isFolder) {
      return (
        <div key={node.path}>
          <button
            type="button"
            onClick={() => toggle(node.path)}
            aria-expanded={isOpen}
            className="flex w-full items-center gap-2 rounded-md py-1.5 pr-2 text-left font-mono text-xs text-[#E5E7EB] transition-colors hover:bg-white/5 focus-visible:outline-2 focus-visible:outline-[#D99B26]"
            style={{ paddingLeft: `${depth * 16 + 8}px` }}
          >
            {isOpen ? (
              <ChevronDown className="h-3.5 w-3.5 shrink-0 text-[#6B7280]" />
            ) : (
              <ChevronRight className="h-3.5 w-3.5 shrink-0 text-[#6B7280]" />
            )}
            {isOpen ? (
              <FolderOpen className="h-3.5 w-3.5 shrink-0 text-[#D99B26]" />
            ) : (
              <Folder className="h-3.5 w-3.5 shrink-0 text-[#D99B26]/80" />
            )}
            <span className="truncate">{node.name}/</span>
            {node.children ? (
              <span className="ml-auto shrink-0 text-[11px] tabular-nums text-[#6B7280]">
                {node.children.length}
              </span>
            ) : null}
          </button>
          {isOpen && node.children ? (
            <div>{node.children.map((child) => renderNode(child, depth + 1))}</div>
          ) : null}
        </div>
      );
    }

    const Icon =
      node.kind === 'audio'
        ? FileAudio
        : node.kind === 'artwork'
          ? ImageIcon
          : node.kind === 'playlist'
            ? FileText
            : FileJson;

    return (
      <div
        key={node.path}
        className="flex items-center gap-2 py-1 pr-2 font-mono text-xs text-[#9CA3AF]"
        style={{ paddingLeft: `${depth * 16 + 26}px` }}
      >
        <Icon className="h-3.5 w-3.5 shrink-0 text-[#6B7280]" />
        <span className="truncate">{node.name}</span>
        {node.sizeHint ? (
          <span className="ml-auto shrink-0 text-[11px] tabular-nums text-[#6B7280]">
            {node.sizeHint}
          </span>
        ) : null}
      </div>
    );
  };

  return (
    <div className="max-h-[380px] overflow-y-auto rounded-lg border border-white/8 bg-[#101215] p-2">
      {renderNode(root, 0)}
    </div>
  );
}
