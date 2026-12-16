// One keeper, for a server that runs Node.
import { serve } from "@hono/node-server";
import { keeperFrom } from "./settings.ts";

const keeper = keeperFrom(process.env);
const port = Number(process.env.PORT ?? 8790);
serve({ fetch: (request) => keeper.fetch(request), port }, () => console.log(`Meridio keeper on http://localhost:${port}`));
