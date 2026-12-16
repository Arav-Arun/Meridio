// One keeper, for platforms that call a function for each request and hand it its settings, such as Cloudflare Workers.
import type { Keeper } from "./keeper.ts";
import { keeperFrom } from "./settings.ts";

let keeper: Keeper | undefined;

export default {
  fetch(request: Request, env?: Record<string, string | undefined>): Promise<Response> {
    // Cloudflare hands over the settings. Vercel and others have them in the environment.
    keeper ??= keeperFrom({ ...globalThis.process?.env, ...env });
    return keeper.fetch(request);
  },
};
