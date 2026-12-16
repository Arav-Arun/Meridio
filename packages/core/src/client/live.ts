import type { Context } from "./session.ts";

/** Our server tells every browser about every change. What matters to this person is worked out here. */
export function watch(ctx: Context, ids: string[], changed: () => void): () => void {
  const watched = new Set(ids);
  return ctx.api.live((folder) => {
    if (folder === undefined || watched.has(folder)) changed();
    else void concernsMe(ctx, folder).then((mine) => mine && changed(), () => undefined);
  });
}

async function concernsMe(ctx: Context, folder: string): Promise<boolean> {
  const isNew = await ctx.feed.update();
  return isNew || (await ctx.feed.folders()).includes(folder);
}
