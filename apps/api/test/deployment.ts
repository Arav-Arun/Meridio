// Read-only checks against a deployed release. No credentials or test accounts required.
import assert from "node:assert/strict";
import { testnet } from "@meridio/core";

const web = new URL(process.argv[2] ?? "https://meridioapp.xyz").origin;
const api = new URL(process.argv[3] ?? "https://meridio-api.fly.dev").origin;

async function request(url: string, options: RequestInit = {}): Promise<Response> {
  const response = await fetch(url, { redirect: "error", signal: AbortSignal.timeout(15_000), ...options });
  assert(response.ok, `${url} returned ${response.status}`);
  return response;
}

async function checkWeb() {
  const root = await request(web);
  const policy = root.headers.get("content-security-policy") ?? "";
  const origins = policy.split(";").find((line) => line.trim().startsWith("connect-src "))?.trim().split(/\s+/);
  for (const host of [api, ...[testnet.rpcUrl, ...testnet.keepers].map((url) => new URL(url).origin)]) assert(origins?.includes(host), `Browser policy blocks ${host}`);
  assert.match(root.headers.get("permissions-policy") ?? "", /microphone=\(self\)/);
  const html = await root.text();
  const script = html.match(/src="(\/assets\/[^"]+\.js)"/)?.[1];
  assert(script, "Missing app script");
  const [bundle, manifest, ...pages] = await Promise.all(
    [script, "/manifest.webmanifest", "/drive", "/start", "/l", "/buy/" + "0".repeat(64)].map((path) => request(web + path)),
  );
  const javascript = await bundle!.text();
  for (const value of [api, testnet.drive, testnet.directory]) assert(javascript.includes(value), `Unexpected build, missing ${value}`);
  for (const page of pages) assert((await page.text()).includes(script), `Wrong app at ${page.url}`);
  const app = await manifest!.json() as { start_url: string; icons: { src: string }[] };
  assert.equal(app.start_url, "/drive");
  assert(app.icons.length);
  for (const path of new Set(["/favicon.svg", ...app.icons.map((icon) => icon.src)])) {
    const icon = await request(web + path);
    assert.match(icon.headers.get("content-type") ?? "", /^image\//);
    await icon.body?.cancel();
  }
  console.log("Web app, routes, icons and browser policies passed at", web);
}

async function checkApi() {
  const headers = { Origin: web };
  const [health, preflight, live] = await Promise.all([
    request(api + "/health", { headers }),
    request(api + "/relay", { method: "OPTIONS", headers: { ...headers, "Access-Control-Request-Method": "POST", "Access-Control-Request-Headers": "content-type" } }),
    request(api + "/live", { headers }),
  ]);
  try {
    for (const response of [health, preflight, live]) assert.equal(response.headers.get("access-control-allow-origin"), web, response.url);
    assert.deepEqual(await health.json(), { ok: true });
    assert.match(preflight.headers.get("access-control-allow-methods") ?? "", /POST/);
    assert.match(preflight.headers.get("access-control-allow-headers") ?? "", /content-type/i);
    assert.match(live.headers.get("content-type") ?? "", /^text\/event-stream/);
    const reader = live.body!.pipeThrough(new TextDecoderStream()).getReader();
    try {
      let text = "";
      while (!text.includes("\n\n")) {
        const part = await reader.read();
        assert(!part.done, "Event stream closed before first heartbeat");
        text += part.value;
      }
      assert.match(text, /event: still-here/);
    } finally {
      await reader.cancel();
    }
  } finally {
    if (!live.body?.locked) await live.body?.cancel();
  }
  console.log("Health, CORS and live updates passed at", api);
}

async function checkKeepers() {
  const keys = await Promise.all(testnet.keepers.map(async (url) => ((await (await request(url)).json()) as { boxes: string }).boxes));
  assert.equal(new Set(keys).size, keys.length, "Two key services share a secret");
  console.log("All three key services answer, each with a secret of its own");
}

await Promise.all([checkWeb(), checkApi(), checkKeepers()]);
if (web === "https://meridioapp.xyz") {
  const path = "/start?next=%2Fdrive";
  const www = await fetch("https://www.meridioapp.xyz" + path, { redirect: "manual", signal: AbortSignal.timeout(15_000) });
  assert.equal(www.status, 308);
  assert.equal(www.headers.get("location"), web + path);
  console.log("www redirects to the primary site and preserves the path and query");
}
