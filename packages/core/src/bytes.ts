/** Bytes backed by a plain ArrayBuffer, which is what WebCrypto and Blob accept. */
export type Bytes = Uint8Array<ArrayBuffer>;

export function concat(...parts: Uint8Array[]): Bytes {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const part of parts) {
    out.set(part, at);
    at += part.length;
  }
  return out;
}

export const utf8 = (text: string): Bytes => new Uint8Array(new TextEncoder().encode(text));
export const random = (n: number): Bytes => crypto.getRandomValues(new Uint8Array(n));
export const toHex = (b: Uint8Array): string => Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("");

export function fromHex(text: string, length?: number): Bytes {
  if (!/^([0-9a-f]{2})*$/.test(text) || (length !== undefined && text.length !== length * 2)) throw new Error("Invalid hex");
  return Uint8Array.from(text.match(/../g) ?? [], (x) => parseInt(x, 16));
}

export function toBase64(b: Uint8Array): string {
  let text = "";
  for (const x of b) text += String.fromCharCode(x);
  return btoa(text);
}

export function toBase64Url(b: Uint8Array): string {
  return toBase64(b).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

export const fromBase64 = (text: string): Bytes => Uint8Array.from(atob(text), (c) => c.charCodeAt(0));

export function fromBase64Url(text: string): Bytes {
  if (!/^[\w-]*$/.test(text)) throw new Error("Invalid base64url");
  return fromBase64(text.replace(/-/g, "+").replace(/_/g, "/"));
}

export async function sha256(data: Uint8Array): Promise<Bytes> {
  return new Uint8Array(await crypto.subtle.digest("SHA-256", data as Bytes));
}

export const same = (a: Uint8Array, b: Uint8Array): boolean => a.length === b.length && a.every((x, i) => x === b[i]);
