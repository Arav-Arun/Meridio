import type { Received } from "@meridio/core";

/** A transfer offer can outlive a separate grant to view the same folder. */
export function visibleShares(items: Received[], now: number) {
  const visible: Received[] = [];
  let next: number | null = null;
  for (const item of items) {
    const { folder, offered } = item;
    if (folder.until !== null && folder.until <= now) {
      if (offered) visible.push({ ...item, folder: { ...folder, role: null, until: null } });
      continue;
    }
    visible.push(item);
    if (folder.until !== null && (next === null || folder.until < next)) next = folder.until;
  }
  return { visible, next };
}

/** Stay between the sticky header and the bottom navigation, even for the last file. */
export function menuPosition(anchor: Pick<DOMRect, "top" | "bottom" | "left" | "right">, width: number, height: number,
  viewport: { width: number; top: number; bottom: number }) {
  const above = anchor.top - viewport.top - 6;
  const below = viewport.bottom - anchor.bottom - 6;
  const up = below < height && above > below;
  const maxHeight = Math.max(0, up ? above : below);
  const top = up ? anchor.top - Math.min(height, maxHeight) - 6 : anchor.bottom + 6;
  const aligned = anchor.right - width < 8 ? anchor.left : anchor.right - width;
  const left = Math.max(8, Math.min(aligned, viewport.width - width - 8));
  return { top, left, maxHeight };
}
