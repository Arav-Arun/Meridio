/** Only ever leads to a page of the app, and never carries a share key, a session or any other text along. */
export const afterSignIn = (next: string | null): string =>
  next && /^\/(?:drive|shared|teams|access|settings|(?:drive|buy)\/[0-9a-f]{64})$/.test(next) ? next : "/drive";
