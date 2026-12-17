import { DriveError, type FileEntry, type Folder, type FolderPage, type Place } from "@meridio/core";
import { Download, ExternalLink, FolderInput, FolderPlus, Gift, History, Inbox, MoreHorizontal, Pencil, Share2, ShieldPlus, Tag, Trash2, Upload, Users } from "lucide-react";
import { type DragEvent, type ReactNode, useEffect, useRef, useState } from "react";
import { useLocation } from "wouter";
import { drive, network, useAction, useApp, useLive, useLoad } from "../lib/app.tsx";
import { useExpiry } from "../lib/expiry.ts";
import { explorer, formatUntil, now } from "../lib/format.ts";
import { saveFile, saveFolder } from "../lib/save.ts";
import { ROLE } from "../lib/words.ts";
import { AccessDialog, People } from "./AccessDialog.tsx";
import { EndingSoon } from "./EndingSoon.tsx";
import { FilePreview } from "./FilePreview.tsx";
import { HistoryDialog } from "./HistoryDialog.tsx";
import { FileRows, FolderRows } from "./rows.tsx";
import { RequestDialog, RequestNote } from "./RequestDialog.tsx";
import { SellDialog } from "./SellDialog.tsx";
import { ShareDialog } from "./ShareDialog.tsx";
import { FormDialog, GiveDialog, GuardDialog, MoveDialog, NewFolderDialog, RenameDialog } from "./small-dialogs.tsx";
import { BackLink, Button, Chip, EmptyState, ErrorNote, Menu, MenuItem, MenuLink, Skeleton } from "./ui.tsx";
import { UploadQueue, useUploads } from "./UploadQueue.tsx";
import { VersionsDialog } from "./VersionsDialog.tsx";

const icon = { size: 16, "aria-hidden": true } as const;

export function FolderView({ id }: { id: string }) {
  const { changed } = useApp();
  const { data, error } = useLoad(`page:${id}`, () => drive.page(id));
  useLive([id]);
  const until = data?.folder.until;
  useExpiry(until, changed);
  // Hide cached files and any open preview while checking for an extension or another grant.
  const expired = until != null && until <= now();
  if (!data || expired) {
    const problem = expired ? new DriveError("no-access") : error;
    return problem ? <div className="grid gap-4"><BackLink href="/drive">My drive</BackLink><ErrorNote error={problem} /></div> : <Skeleton rows={5} />;
  }
  return <OpenFolder key={data.folder.role} page={data} error={error} />;
}

function OpenFolder({ page: { folder, folders, files }, error }: { page: FolderPage; error: unknown }) {
  const [, go] = useLocation();
  // One dialog at a time. Whatever opens it hands over the dialog itself.
  const [dialog, setDialog] = useState<ReactNode>(null);
  const [preview, setPreview] = useState<FileEntry>();
  const [picked, setSelected] = useState<ReadonlySet<string>>(new Set());
  const picker = useRef<HTMLInputElement>(null);
  const dragDepth = useRef(0);
  const [draggingFiles, setDraggingFiles] = useState(false);
  const uploads = useUploads(folder.id);
  const saving = useAction();
  const close = () => setDialog(null);
  const previewCurrent = preview && files.some((file) => file.id === preview.id && file.version === preview.version && file.name === preview.name);

  const { id, name, role, kind } = folder;
  const isHome = id === drive.home;
  const isTeam = kind === "team";
  const isRequest = kind === "request";
  const owns = role === "owner";
  const manages = owns || role === "manager";
  const writes = (manages || role === "editor") && !isTeam;
  // A file that was shared by itself has people of its own, and only the owner can close it to them or take it along.
  const movable = (file: FileEntry) => writes && (owns || !file.alone);
  // A live refresh may remove a file or change which files can be moved.
  const selected = new Set(files.filter((file) => picked.has(file.id) && movable(file)).map((file) => file.id));
  useEffect(() => {
    if (selected.size !== picked.size) setSelected(selected);
    if (preview && !previewCurrent) setPreview(undefined);
  }, [selected, picked, preview, previewCurrent]);
  const canDrop = (event: DragEvent) => writes && !dialog && !preview && event.dataTransfer.types.includes("Files");
  const place: Place = { folder: id };
  // People share what's inside My drive, never My drive itself.
  const shareable = manages && !isHome;

  const share = () => setDialog(<ShareDialog place={place} name={name} peopleOnly={isTeam} onClose={close} />);
  const access = () => setDialog(<AccessDialog id={id} name={name} canManage={manages} owns={owns} onShare={share} onClose={close} />);
  const select = (file: string) => setSelected((now) => (now.has(file) ? new Set([...now].filter((other) => other !== file)) : new Set([...now, file])));
  const removeFiles = (ids: string[], label: string) =>
    setDialog(
      <FormDialog title={`Delete ${label}?`} action="Delete" danger onClose={close} onSubmit={async () => (await drive.deleteFiles(id, ids), setSelected(new Set()))}>
        <p className="text-sm text-muted">It disappears for everyone, and anyone you shared it with loses access. Copies people already saved stay with them.</p>
      </FormDialog>,
    );

  const moveFiles = (ids: string[]) => setDialog(<MoveDialog title={ids.length === 1 ? "Move this file" : `Move ${ids.length} files`} fits={({ folder: to }) => to.id !== id && to.role !== "viewer"} onMove={async (to) => (await drive.move(id, to, ids), setSelected(new Set()))} onClose={close} />);

  const moveThis = () =>
    setDialog(<MoveDialog title={`Move ${name}`} inside={id} fits={({ folder: to }) => to.role === "owner" && to.id !== folder.parent} onMove={async (to) => (await drive.moveFolder(folder, to), go(`/drive/${id}`))} onClose={close} />);

  const fileMenu = (file: FileEntry) => (
    <>
      <MenuItem icon={<Download {...icon} />} onClick={() => void saving.run(() => saveFile(file))}>Download</MenuItem>
      <MenuItem icon={<History {...icon} />} onClick={() => setDialog(<VersionsDialog file={file} canWrite={writes} onClose={close} />)}>Versions and checks</MenuItem>
      {file.alone && manages && <MenuItem icon={<Users {...icon} />} onClick={() => setDialog(<AccessDialog id={file.alone!} name={file.name} canManage owns={owns} onShare={() => shareFile(file)} onClose={close} />)}>Who can open it</MenuItem>}
      {owns && <MenuItem icon={<Tag {...icon} />} onClick={() => setDialog(<SellDialog place={{ folder: id, file: file.id }} name={file.name} existing={file.alone} onClose={close} />)}>Sell</MenuItem>}
      {writes && <MenuItem icon={<Pencil {...icon} />} onClick={() => setDialog(<RenameDialog name={file.name} onRename={(next) => drive.renameFile(file, next)} onClose={close} />)}>Rename</MenuItem>}
      {movable(file) && <MenuItem icon={<FolderInput {...icon} />} onClick={() => moveFiles([file.id])}>Move</MenuItem>}
      {movable(file) && <MenuItem icon={<Trash2 {...icon} />} danger onClick={() => removeFiles([file.id], file.name)}>Delete</MenuItem>}
    </>
  );
  const shareFile = (file: FileEntry) => setDialog(<ShareDialog place={{ folder: id, file: file.id }} name={file.name} onClose={close} />);

  return (
    <div
      className="relative flex flex-col gap-6"
      onDragEnter={(event) => {
        if (!canDrop(event)) return;
        event.preventDefault();
        dragDepth.current++;
        setDraggingFiles(true);
      }}
      onDragOver={(event) => {
        if (!canDrop(event)) return;
        event.preventDefault();
        event.dataTransfer.dropEffect = "copy";
      }}
      onDragLeave={() => {
        dragDepth.current = Math.max(0, dragDepth.current - 1);
        if (dragDepth.current === 0) setDraggingFiles(false);
      }}
      onDrop={(event) => {
        if (!canDrop(event)) return;
        event.preventDefault();
        dragDepth.current = 0;
        setDraggingFiles(false);
        void uploads.add(event.dataTransfer.files);
      }}
    >
      {draggingFiles && (
        <div className="pointer-events-none absolute inset-0 z-10 grid place-items-center border-2 border-dashed border-action bg-action-soft/95 text-lg font-semibold text-action">
          Drop files to upload
        </div>
      )}
      {!isHome && <BackLink href={folder.parent ? (folder.parent === drive.home ? (isTeam ? "/teams" : "/drive") : `/drive/${folder.parent}`) : "/shared"} />}
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div className="min-w-0">
          <h1 className="line-clamp-2 [overflow-wrap:anywhere]" title={name}>{name}</h1>
          {!isHome && (
            <div className="mt-2.5 flex flex-wrap gap-2">
              {role && <Chip>{owns ? "Yours" : ROLE[role]}</Chip>}
              {folder.until !== null && <Chip tone="warn">{formatUntil(folder.until)}</Chip>}
              {folder.guarded && <Chip tone="good"><ShieldPlus size={14} aria-hidden />Extra protection</Chip>}
            </div>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {writes && <Button variant="primary" onClick={() => picker.current?.click()}><Upload {...icon} />Upload</Button>}
          {shareable && <Button variant={isTeam ? "primary" : "secondary"} onClick={share}><Share2 {...icon} />{isTeam ? "Add people" : "Share"}</Button>}
          {writes && isHome && <Button onClick={() => setDialog(<NewFolderDialog parent={folder} onMade={(made) => go(`/drive/${made.id}`)} onClose={close} />)}><FolderPlus {...icon} />New folder</Button>}
          {isHome && <Button onClick={() => setDialog(<RequestDialog onMade={(made) => go(`/drive/${made.id}`)} onClose={close} />)}><Inbox {...icon} />Ask for a file</Button>}
          {!isHome && (
            <Menu label="More for this folder" icon={<MoreHorizontal size={19} aria-hidden />} className="flex min-h-10 items-center border border-ink bg-card px-3 hover:bg-paper">
              {writes && <MenuItem icon={<FolderPlus {...icon} />} onClick={() => setDialog(<NewFolderDialog parent={folder} onMade={(made) => go(`/drive/${made.id}`)} onClose={close} />)}>New folder</MenuItem>}
              {!isTeam && <MenuItem icon={<Users {...icon} />} onClick={access}>Who can open it</MenuItem>}
              <MenuItem icon={<History {...icon} />} onClick={() => setDialog(<HistoryDialog id={id} name={name} onClose={close} />)}>History</MenuItem>
              {files.length + folders.length > 0 && <MenuItem icon={<Download {...icon} />} disabled={saving.busy} onClick={() => void saving.run(() => saveFolder(folder))}>Download all</MenuItem>}
              {owns && !isTeam && <MenuItem icon={<FolderInput {...icon} />} onClick={moveThis}>Move</MenuItem>}
              {owns && <MenuItem icon={<Pencil {...icon} />} onClick={() => setDialog(<RenameDialog name={name} onRename={(next) => drive.renameFolder(id, next)} onClose={close} />)}>Rename</MenuItem>}
              {owns && !isTeam && <MenuItem icon={<Tag {...icon} />} onClick={() => setDialog(<SellDialog place={place} name={name} existing={id} onClose={close} />)}>Sell</MenuItem>}
              {owns && <MenuItem icon={<ShieldPlus {...icon} />} onClick={() => setDialog(<GuardDialog folder={folder} onClose={close} />)}>{folder.guarded ? "Turn off extra protection" : "Extra protection"}</MenuItem>}
              {owns && <MenuItem icon={<Gift {...icon} />} onClick={() => setDialog(<GiveDialog id={id} name={name} onClose={close} />)}>Give to someone</MenuItem>}
              <MenuLink icon={<ExternalLink {...icon} />} href={explorer("contract", network.drive)}>See the contract</MenuLink>
              {owns && <MenuItem icon={<Trash2 {...icon} />} danger onClick={() => setDialog(<DeleteFolder folder={folder} onGone={() => go(isTeam ? "/teams" : "/drive")} onClose={close} />)}>Delete</MenuItem>}
            </Menu>
          )}
        </div>
      </div>
      <ErrorNote error={error ?? saving.error} />

      {isTeam ? (
        <TeamPeople id={id} canManage={manages} owns={owns} />
      ) : (
        <>
          {isHome && <EndingSoon />}
          {isRequest && <RequestNote folder={folder} answered={files.length > 0} />}
          {writes && <UploadQueue uploads={uploads} picker={picker} />}
          <FolderRows folders={folders.filter((child) => child.kind !== "team")} />
          {files.length > 0 && (
            <section className="flex flex-col gap-2.5">
              <div className="flex min-h-10 flex-wrap items-center justify-between gap-1">
                <h2 className="whitespace-nowrap text-sm font-semibold" aria-live="polite">{selected.size > 0 ? `${selected.size} selected` : files.length === 1 ? "1 file" : `${files.length} files`}</h2>
                {selected.size > 0 && (
                  <span className="ml-auto flex gap-1 max-sm:*:px-2 max-sm:[&_svg]:hidden">
                    <Button variant="quiet" onClick={() => setSelected(new Set())}>Clear</Button>
                    <Button variant="quiet" onClick={() => moveFiles([...selected])}><FolderInput {...icon} />Move</Button>
                    <Button variant="quiet" className="text-danger" onClick={() => removeFiles([...selected], selected.size === 1 ? "this file" : `${selected.size} files`)}><Trash2 {...icon} />Delete</Button>
                  </span>
                )}
              </div>
              <FileRows files={files} selected={selected} {...(writes && { onSelect: select, canSelect: movable })} {...(manages && { onShare: shareFile })} menu={fileMenu}
                onOpen={setPreview} />
            </section>
          )}
          {!isRequest && files.length === 0 && folders.every((child) => child.kind === "team") && (
            <EmptyState title={isHome ? "Your drive is ready" : "Nothing in here yet"}>
              {writes && <p>Add a file and it’s encrypted before it leaves this device. Share it for an hour, a week or until you say stop.</p>}
              {writes && <Button variant="primary" onClick={() => picker.current?.click()}><Upload {...icon} />Choose files</Button>}
            </EmptyState>
          )}
        </>
      )}
      {preview && previewCurrent && <FilePreview file={preview} onClose={() => setPreview(undefined)} />}
      {dialog}
    </div>
  );
}

function TeamPeople({ id, canManage, owns }: { id: string; canManage: boolean; owns: boolean }) {
  const { data, error } = useLoad(`access:${id}`, () => drive.accessList(id));
  return (
    <section className="flex flex-col gap-3">
      <p className="text-sm text-muted">Share a folder with this team, and everyone here can open it. Remove someone here, and they lose all of those folders at once.</p>
      <ErrorNote error={error} />
      {data ? <People id={id} access={data} canManage={canManage} owns={owns} /> : !error && <Skeleton rows={2} />}
    </section>
  );
}

function DeleteFolder({ folder, onGone, onClose }: { folder: Folder; onGone: () => void; onClose: () => void }) {
  return (
    <FormDialog title={`Delete ${folder.name}?`} action="Delete" danger onClose={onClose} onSubmit={async () => (await drive.deleteFolder(folder), onGone())}>
      <p className="text-sm text-muted">Everyone loses access first, then it leaves your drive with everything in it. Copies people already saved stay with them.</p>
    </FormDialog>
  );
}
