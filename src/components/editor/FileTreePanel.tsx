import React, { useMemo, useState } from 'react';
import {
  ChevronDown,
  ChevronRight,
  FileCode2,
  FileText,
  Folder,
  FolderOpen,
  Maximize2,
  Minimize2,
  Plus,
  RefreshCw,
  Search,
  X,
} from 'lucide-react';
import type { EditorFileChangeStatus, EditorTreeNode } from '../../types/editor.ts';

interface SearchResultItem {
  path: string;
  name: string;
  matchType: 'filename' | 'content';
  lineNumber?: number;
  preview?: string;
}

interface FileTreePanelProps {
  tree: EditorTreeNode[];
  selectedPath: string | null;
  onSelectFile: (relPath: string) => void;
  onRefreshTree: () => void;
  onCreateNewFile: () => void;
  isFullScreen: boolean;
  onToggleFullScreen: () => void;
  compact?: boolean;
}

function changeBadgeText(status?: EditorFileChangeStatus): { label: string; cls: string } | null {
  if (!status) return null;
  if (status === 'added') return { label: '+', cls: 'text-emerald-300 border-emerald-400/35 bg-emerald-500/10' };
  if (status === 'modified') return { label: 'M', cls: 'text-amber-200 border-amber-400/35 bg-amber-500/10' };
  return { label: 'D', cls: 'text-red-300 border-red-400/35 bg-red-500/10' };
}

function folderHasChange(node: EditorTreeNode): boolean {
  if (node.changeStatus) return true;
  return Boolean(node.children?.some((child) => folderHasChange(child)));
}

export const FileTreePanel: React.FC<FileTreePanelProps> = ({
  tree,
  selectedPath,
  onSelectFile,
  onRefreshTree,
  onCreateNewFile,
  isFullScreen,
  onToggleFullScreen,
}) => {
  const [expandedDirs, setExpandedDirs] = useState<Record<string, boolean>>({
    src: true,
    'src/components': true,
    server: true,
  });
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [searchResults, setSearchResults] = useState<SearchResultItem[]>([]);
  const [searching, setSearching] = useState(false);

  const toggleDir = (dirPath: string) => {
    setExpandedDirs((prev) => ({ ...prev, [dirPath]: !prev[dirPath] }));
  };

  const handleSearch = async (val: string) => {
    setSearchQuery(val);
    const trimmed = val.trim();
    if (!trimmed) {
      setSearchResults([]);
      return;
    }
    setSearching(true);
    try {
      const res = await fetch(`/api/editor/search?q=${encodeURIComponent(trimmed)}`);
      const data = (await res.json()) as { ok?: boolean; results?: SearchResultItem[] };
      if (data.ok && Array.isArray(data.results)) {
        setSearchResults(data.results);
      }
    } catch {
      // ignore transient error
    } finally {
      setSearching(false);
    }
  };

  const flattenedCount = useMemo(() => {
    let count = 0;
    const walk = (nodes: EditorTreeNode[]) => {
      for (const n of nodes) {
        if (n.type === 'file') count++;
        if (n.children) walk(n.children);
      }
    };
    walk(tree);
    return count;
  }, [tree]);

  const renderNodes = (nodes: EditorTreeNode[], depth = 0): React.ReactNode => {
    return nodes.map((node) => {
      if (node.type === 'directory') {
        const isOpen = Boolean(expandedDirs[node.path]);
        const hasChildChange = folderHasChange(node);
        return (
          <div key={node.path}>
            <button
              type="button"
              onClick={() => toggleDir(node.path)}
              style={{ paddingLeft: `${8 + depth * 12}px` }}
              className="w-full min-h-[30px] pr-2.5 py-1 flex items-center gap-1.5 text-left text-xs text-zinc-300 hover:text-white hover:bg-white/[0.04] rounded-md transition-colors"
            >
              {isOpen ? (
                <ChevronDown className="w-3.5 h-3.5 text-zinc-500 shrink-0" />
              ) : (
                <ChevronRight className="w-3.5 h-3.5 text-zinc-500 shrink-0" />
              )}
              {isOpen ? (
                <FolderOpen className="w-3.5 h-3.5 text-zinc-300 shrink-0" />
              ) : (
                <Folder className="w-3.5 h-3.5 text-zinc-400 shrink-0" />
              )}
              <span className="truncate flex-1">{node.name}</span>
              {hasChildChange && (
                <span className="w-1.5 h-1.5 rounded-full bg-amber-300 shrink-0" title="Contains modified files" />
              )}
            </button>
            {isOpen && node.children && node.children.length > 0 && (
              <div>{renderNodes(node.children, depth + 1)}</div>
            )}
          </div>
        );
      }

      const active = selectedPath === node.path;
      const badge = changeBadgeText(node.changeStatus);
      const isCode = /\.(tsx?|jsx?|css|html|json)$/i.test(node.name);
      return (
        <button
          key={node.path}
          type="button"
          onClick={() => onSelectFile(node.path)}
          style={{ paddingLeft: `${22 + depth * 12}px` }}
          className={`w-full min-h-[30px] pr-2 py-1 flex items-center gap-1.5 text-left text-xs rounded-md transition-colors ${
            active
              ? 'bg-white/[0.12] text-white font-medium border border-white/15'
              : 'text-zinc-300 hover:text-white hover:bg-white/[0.04]'
          }`}
        >
          {isCode ? (
            <FileCode2 className="w-3.5 h-3.5 text-zinc-400 shrink-0" />
          ) : (
            <FileText className="w-3.5 h-3.5 text-zinc-400 shrink-0" />
          )}
          <span className="truncate flex-1">{node.name}</span>
          {badge && (
            <span className={`px-1.5 py-0.2 rounded border text-[9px] font-mono shrink-0 ${badge.cls}`}>
              {badge.label}
            </span>
          )}
        </button>
      );
    });
  };

  return (
    <div className="flex flex-col h-full min-h-0 bg-[#09090C]">
      {/* Header */}
      <div className="px-3 py-2 border-b border-white/10 flex items-center justify-between gap-2 shrink-0">
        <div className="flex items-center gap-2 min-w-0">
          <Folder className="w-4 h-4 text-zinc-300 shrink-0" />
          <span className="text-xs font-semibold text-white truncate">Project Files</span>
          <span className="text-[10px] font-mono text-zinc-500 tabular-nums shrink-0">
            {flattenedCount}
          </span>
        </div>
        <div className="flex items-center gap-1 shrink-0">
          <button
            type="button"
            onClick={() => {
              setSearchOpen((prev) => !prev);
              if (searchOpen) {
                setSearchQuery('');
                setSearchResults([]);
              }
            }}
            aria-label="Search project files"
            title="Search files"
            className={`w-7 h-7 rounded-lg flex items-center justify-center transition-colors ${
              searchOpen ? 'bg-white text-black' : 'text-zinc-400 hover:text-white hover:bg-white/10'
            }`}
          >
            <Search className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={onCreateNewFile}
            aria-label="Create new file"
            title="New file"
            className="w-7 h-7 rounded-lg text-zinc-400 hover:text-white hover:bg-white/10 flex items-center justify-center transition-colors"
          >
            <Plus className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={onRefreshTree}
            aria-label="Refresh files"
            title="Refresh files"
            className="w-7 h-7 rounded-lg text-zinc-400 hover:text-white hover:bg-white/10 flex items-center justify-center transition-colors"
          >
            <RefreshCw className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={onToggleFullScreen}
            aria-label={isFullScreen ? 'Exit full screen files' : 'Expand files full screen'}
            title={isFullScreen ? 'Exit full screen' : 'Expand Files'}
            className="w-7 h-7 rounded-lg text-zinc-400 hover:text-white hover:bg-white/10 flex items-center justify-center transition-colors"
          >
            {isFullScreen ? <Minimize2 className="w-3.5 h-3.5" /> : <Maximize2 className="w-3.5 h-3.5" />}
          </button>
        </div>
      </div>

      {/* Search Input */}
      {searchOpen && (
        <div className="px-2.5 py-2 border-b border-white/10 bg-[#050507] shrink-0">
          <div className="relative flex items-center">
            <Search className="w-3.5 h-3.5 text-zinc-500 absolute left-2.5" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => void handleSearch(e.target.value)}
              placeholder="Search file names or code..."
              autoFocus
              className="w-full min-h-[34px] bg-[#0D0D11] border border-white/15 rounded-lg pl-8 pr-7 text-xs text-white placeholder:text-zinc-500 focus:outline-none focus:border-white/35"
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => void handleSearch('')}
                className="absolute right-2 text-zinc-400 hover:text-white"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
        </div>
      )}

      {/* Body */}
      <div className="flex-1 min-h-0 overflow-y-auto p-1.5 space-y-0.5">
        {searchOpen && searchQuery.trim() ? (
          searching ? (
            <p className="p-3 text-xs text-zinc-500">Searching project...</p>
          ) : searchResults.length === 0 ? (
            <p className="p-3 text-xs text-zinc-500">No files matched "{searchQuery}".</p>
          ) : (
            searchResults.map((res, idx) => (
              <button
                key={`${res.path}_${idx}`}
                type="button"
                onClick={() => onSelectFile(res.path)}
                className={`w-full px-2.5 py-2 rounded-lg text-left border transition-colors ${
                  selectedPath === res.path
                    ? 'bg-white/10 border-white/25 text-white'
                    : 'border-transparent hover:bg-white/[0.04] text-zinc-300'
                }`}
              >
                <p className="text-xs font-medium truncate">{res.path}</p>
                {res.preview && (
                  <p className="text-[10px] font-mono text-zinc-500 truncate mt-0.5">
                    L{res.lineNumber}: {res.preview}
                  </p>
                )}
              </button>
            ))
          )
        ) : tree.length === 0 ? (
          <p className="p-3 text-xs text-zinc-500">No project files loaded.</p>
        ) : (
          renderNodes(tree)
        )}
      </div>
    </div>
  );
};
