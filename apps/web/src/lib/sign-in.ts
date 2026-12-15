// Passkeys and wallet unlock messages depend on the hostname. Only carry an app route
// between sites, never a share secret, session, or arbitrary query string.
export function afterSignIn(next: string | null): string {
  return next && /^\/(?:drive|shared|teams|access|settings|(?:drive|buy)\/[0-9a-f]{64})$/.test(next) ? next : "/drive";
}

export function otherSignIn(host: string, next: string | null) {
  const original = "meridio-kappa.vercel.app";
  const primary = "meridioapp.xyz";
  if (host !== primary && host !== original) return null;
  const url = new URL("/start", "https://" + (host === primary ? original : primary));
  if (next) url.searchParams.set("next", afterSignIn(next));
  return url;
}
