import { Plus } from "lucide-react";
import { useState } from "react";
import { useLocation } from "wouter";
import { FolderRows } from "../components/rows.tsx";
import { NewFolderDialog } from "../components/small-dialogs.tsx";
import { Button, EmptyState, ErrorNote, Skeleton } from "../components/ui.tsx";
import { drive, useLoad } from "../lib/app.tsx";

export function Teams() {
  const { data, error } = useLoad(`page:${drive.home}`, () => drive.page(drive.home));
  const [making, setMaking] = useState(false);
  const [, go] = useLocation();
  const teams = data?.folders.filter((folder) => folder.kind === "team");
  const make = <Button variant="primary" onClick={() => setMaking(true)}><Plus size={16} aria-hidden />New team</Button>;
  return (
    <div className="flex flex-col gap-6">
      <div className="flex items-end justify-between gap-4"><h1>Teams</h1>{teams && teams.length > 0 && make}</div>
      <ErrorNote error={error} />
      {!data && !error && <Skeleton />}
      {teams?.length === 0 && <EmptyState title="Share with many people at once"><p>Put people in a team, then share folders with the team. Whoever joins or leaves gains or loses them all.</p>{make}</EmptyState>}
      {teams && <FolderRows folders={teams} />}
      {making && data && <NewFolderDialog parent={data.folder} kind="team" onMade={(team) => go(`/drive/${team.id}`)} onClose={() => setMaking(false)} />}
    </div>
  );
}
