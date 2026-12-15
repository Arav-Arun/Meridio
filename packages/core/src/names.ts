/** Mirrors `valid` in contracts/directory/src/lib.rs. */
export const isName = (name: string): boolean => name.length >= 3 && name.length <= 24 && /^[a-z0-9]+(-[a-z0-9]+)*$/.test(name);

export const isAddress = (text: string): boolean => /^[CG][A-Z2-7]{55}$/.test(text);

export const shortAddress = (address: string): string => `${address.slice(0, 4)}…${address.slice(-4)}`;
