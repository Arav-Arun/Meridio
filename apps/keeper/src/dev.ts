// All three keepers on one computer, for trying things out. Really keeping folders safe takes three separate places.
import { serve } from "@hono/node-server";
import { keeperFrom } from "./settings.ts";

const FIRST_PORT = 8791;
const secrets = process.env.KEEPER_KEYS?.split(",") ?? [];
if (secrets.length !== 3) throw new Error('Missing KEEPER_KEYS. Run "pnpm run setup" first.');
for (const [i, secret] of secrets.entries()) {
  const keeper = keeperFrom(process.env, secret);
  serve({ fetch: (request) => keeper.fetch(request), port: FIRST_PORT + i }, ({ port }) => console.log(`Meridio keeper ${i + 1} on http://localhost:${port}`));
}
