
import { People } from "../components/AccessDialog.tsx";
import { EndingSoon } from "../components/EndingSoon.tsx";
import { EmptyState, ErrorNote, Skeleton } from "../components/ui.tsx";
import { drive, useLoad } from "../lib/app.tsx";

export function Access() {
  const { data, error } = useLoad("access", () => drive.sharedThings());
  return (
    <div className="flex flex-col gap-6">
      <h1>Who has access</h1>
      <ErrorNote error={error} />
      <EndingSoon />
      {!data && !error && <Skeleton />}
      {data?.length === 0 && <EmptyState title="Only you"><p>Nobody else can open anything in your drive. When you share something, it’s listed here.</p></EmptyState>}
      {data?.map(({ id, name, path, access }) => (
        <section key={id} className="flex flex-col gap-3 border-t border-line pt-5 first-of-type:border-0 first-of-type:pt-0">
          <h2 className="text-lg font-semibold tracking-tight">{name}{path.length > 0 && <span className="ml-2 text-sm font-normal text-muted">in {path.join(", ")}</span>}</h2>
          <People id={id} access={access} canManage owns brief />
        </section>
      ))}
    </div>
  );
}
