import assert from "node:assert/strict";
import { test } from "node:test";
import type { Received } from "@meridio/core";
import { menuPosition, visibleShares } from "../src/lib/drive-view.ts";

const viewport = { width: 375, top: 76, bottom: 714 };

test("a viewer's left-aligned folder menu stays on screen", () => {
  const anchor = { left: 16, right: 61, top: 243, bottom: 283 };
  const position = menuPosition(anchor, 240, 190, viewport);
  assert.equal(position.left, anchor.left);
  assert(position.top > anchor.bottom);
  assert(position.left + 240 <= viewport.width);
});

test("the last file menu opens above its button and clears the bottom navigation", () => {
  const anchor = { left: 312, right: 352, top: 617, bottom: 657 };
  const position = menuPosition(anchor, 240, 278, viewport);
  assert(position.top >= viewport.top);
  assert(position.top + 278 < anchor.top);
  assert.equal(position.left + 240, anchor.right);
});

test("long menus can scroll between the header and bottom navigation on short screens", () => {
  const bounds = { ...viewport, bottom: 292 };
  const anchor = { left: 245, right: 285, top: 140, bottom: 180 };
  const position = menuPosition(anchor, 240, 480, bounds);
  assert(position.maxHeight > 0);
  assert(position.top >= bounds.top && position.top + position.maxHeight <= bounds.bottom);
});

const item = (id: string, until: number | null, offered = false): Received => ({
  offered, from: { name: "ana", account: "CA" },
  folder: { id, name: id, owner: "CA", parent: null, kind: "folder", role: "viewer", guarded: false, follows: true, until, version: 1 },
});

test("hide expired grants and refresh at the next deadline, retaining permanent shares", () => {
  const shares = [item("ended", 100), item("permanent", null), item("later", 140), item("next", 120)];
  const { visible, next } = visibleShares(shares, 100);
  assert.deepEqual(visible.map(({ folder }) => folder.id), ["permanent", "later", "next"]);
  assert.equal(next, 120);
  assert.equal(visibleShares(shares, 140).next, null);
});

test("an expired grant leaves a pending transfer without claiming ownership or offering a preview", () => {
  const pending = item("project", 100, true);
  const { visible } = visibleShares([pending], 101);
  assert.equal(visible[0]?.offered, true);
  assert.equal(visible[0]?.folder.role, null);
  assert.equal(visible[0]?.folder.until, null);
  assert.equal(pending.folder.role, "viewer");
});
