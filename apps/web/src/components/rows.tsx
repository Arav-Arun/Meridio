import type { FileEntry, Folder } from "@meridio/core";
import { ChevronRight, FileAudio, FileImage, FileSpreadsheet, FileText, FileVideo, Folder as FolderIcon, Inbox, MoreHorizontal, Share2, Users } from "lucide-react";
import type { ReactNode } from "react";
import { Link } from "wouter";
import { formatAgo, formatBytes, formatDate, formatUntil } from "../lib/format.ts";
import { ROLE } from "../lib/words.ts";
import { FileName, Menu } from "./ui.tsx";

const tile = "shrink-0 bg-action-soft p-2 text-action";

export function FileIcon({ type, name }: { type: string; name: string }) {
  const Icon = type.startsWith("image/") ? FileImage
    : type.startsWith("video/") ? FileVideo
    : type.startsWith("audio/") ? FileAudio
    : /\.(csv|xlsx?|ods)$/i.test(name) ? FileSpreadsheet
    : FileText;
  return <Icon size={36} strokeWidth={1.75} className={tile} aria-hidden />;
}

export function KindIcon({ kind }: { kind: Folder["kind"] }) {
  const Icon = kind === "team" ? Users : kind === "file" ? FileText : kind === "request" ? Inbox : FolderIcon;
  return <Icon size={36} strokeWidth={1.75} className={tile} aria-hidden />;
}

const row = "flex min-h-17 items-center gap-2 px-3 py-3 hover:bg-paper/70 sm:gap-3 sm:px-5";

export function FolderRows({ folders }: { folders: Folder[] }) {
  if (folders.length === 0) return null;
  return (
    <ul className="surface divide-y divide-line">
      {folders.map(({ id, name, kind, role, until }) => (
        <li key={id}>
          <Link href={`/drive/${id}`} className={row}>
            <KindIcon kind={kind} />
            <span className="min-w-0 flex-1">
              <span className="block truncate font-semibold">{name}</span>
              {role === "owner" && kind === "request" && <span className="mt-0.5 block text-[13px] text-muted">You asked for this</span>}
              {role && role !== "owner" && <span className="mt-0.5 block truncate text-[13px] text-muted">{ROLE[role]}{until !== null && `. ${formatUntil(until)}`}</span>}
            </span>
            <ChevronRight size={18} className="text-muted" aria-hidden />
          </Link>
        </li>
      ))}
    </ul>
  );
}

interface FileRowsProps {
  files: FileEntry[];
  selected: ReadonlySet<string>;
  onSelect?: (id: string) => void;
  /** Files that can be moved or deleted. */
  canSelect?: (file: FileEntry) => boolean;
  onOpen: (file: FileEntry) => void;
  onShare?: (file: FileEntry) => void;
  menu: (file: FileEntry) => ReactNode;
}

export function FileRows({ files, selected, onSelect, canSelect = () => true, onOpen, onShare, menu }: FileRowsProps) {
  if (files.length === 0) return null;
  return (
    <ul className="surface divide-y divide-line">
      {files.map((file) => (
        <li key={file.id} className={`${row} max-sm:gap-1 max-sm:px-1.5 has-checked:bg-action-soft/50`}>
          {onSelect && (
            <label className="grid min-h-11 w-8 shrink-0 place-items-center">
              <input type="checkbox" className="size-4 accent-action" checked={selected.has(file.id)} disabled={!canSelect(file)} onChange={() => onSelect(file.id)} aria-label={`Select ${file.name}`} />
            </label>
          )}
          <button type="button" title={file.name} onClick={() => onOpen(file)} className="flex min-w-0 flex-1 items-center gap-2 text-left max-[360px]:[&>svg]:hidden sm:gap-3">
            <FileIcon type={file.type} name={file.name} />
            <span className="min-w-0 flex-1">
              <span className="line-clamp-2 font-semibold [overflow-wrap:anywhere] max-sm:line-clamp-3 max-sm:text-[15px]"><FileName name={file.name} /></span>
              <span className="mt-0.5 block truncate text-[13px] text-muted">
                {formatBytes(file.size)} · <span className="max-sm:sr-only">Added by {file.by.name ?? "somebody"} </span>
                <time title={formatDate(file.at)}>{formatAgo(file.at)}</time>
                {file.version > 1 && ` · v${file.version}`}
              </span>
            </span>
          </button>
          <div className="flex shrink-0 items-center">
            {onShare && (
              <button type="button" onClick={() => onShare(file)} aria-label={`Share ${file.name}`} title="Share" className="grid size-10 place-items-center text-muted hover:bg-line/60 hover:text-ink">
                <Share2 size={18} aria-hidden />
              </button>
            )}
            <Menu label={`More for ${file.name}`} icon={<MoreHorizontal size={19} aria-hidden />} className="grid size-10 place-items-center text-muted hover:bg-line/60">
              {menu(file)}
            </Menu>
          </div>
        </li>
      ))}
    </ul>
  );
}
