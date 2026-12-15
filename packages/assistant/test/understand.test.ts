import assert from "node:assert/strict";
import { test } from "node:test";
import { understand } from "../src/understand.ts";

const now = new Date(2026, 11, 15, 10); // A Tuesday
const at = (month: number, day: number) => Math.floor(new Date(2026, month - 1, day, 23, 59).getTime() / 1000);
const says = (text: string, ...intents: unknown[]) => test(text, () => assert.deepEqual(understand(text, now), intents));
const viewer = { role: "viewer", until: null };

says("Find my internship offer letter and share it with Rahul", { do: "share", what: "internship offer letter", people: ["rahul"], ...viewer });
says("Share my project folder with the team until Friday", { do: "share", what: "project folder", people: ["the team"], role: "viewer", until: at(12, 18) });
says("Revoke everyone's access to my financial documents", { do: "revoke", what: "financial documents", people: [] });
says("Organize my college documents by semester", { do: "organize", what: "college documents", by: "semester" });
says("Sell access to my research paper for 2 USDC", { do: "sell", what: "research paper", price: "2", token: "USDC" });
says("Check whether this document has been modified", { do: "check", what: "this" });
says("Show me everyone who has access to my personal files", { do: "access", what: "everything" });

says("Hey Meridio, please let Priya and Sam edit the budget sheet for two weeks", {
  do: "share", what: "budget sheet", people: ["priya", "sam"], role: "editor", until: Math.floor(new Date(2026, 11, 29, 10).getTime() / 1000),
});
says("give rahul access to this folder", { do: "share", what: "this", people: ["rahul"], ...viewer });
says("share the pitch deck with rahul, priya and sam as editors", { do: "share", what: "pitch deck", people: ["rahul", "priya", "sam"], role: "editor", until: null });
says("make a link to my resume until 20 december", { do: "link", what: "resume", until: at(12, 20) });
says("Remove Rahul from my project folder", { do: "revoke", what: "project folder", people: ["rahul"] });
says("revoke Rahul’s access", { do: "revoke", what: "everything", people: ["rahul"] });
says("stop sharing my tax returns", { do: "revoke", what: "tax returns", people: [] });
says("who can open my bank statements?", { do: "access", what: "bank statements" });
says("was my contract changed?", { do: "check", what: "contract" });
says("create a folder called Taxes and share it with rahul", { do: "create", name: "Taxes" }, { do: "share", what: "Taxes", people: ["rahul"], ...viewer });
says("transfer ownership of the design folder to priya", { do: "give", what: "design folder", person: "priya" });
says("delete my old drafts", { do: "delete", what: "old drafts" });
says("where is my passport scan", { do: "find", what: "passport scan" });
says("sell my photos for 5 xlm", { do: "sell", what: "photos", price: "5", token: "XLM" });
says("the weather is nice");
says("share my terms and conditions with rahul", { do: "share", what: "terms and conditions", people: ["rahul"], ...viewer });
