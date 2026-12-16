import assert from "node:assert/strict";
import { test } from "node:test";
import { understand } from "../src/understand.ts";

const now = new Date(2026, 11, 15, 10); // A Tuesday
const at = (month: number, day: number) => Math.floor(new Date(2026, month - 1, day, 23, 59).getTime() / 1000);
const says = (text: string, ...intents: unknown[]) => test(text, () => assert.deepEqual(understand(text, now), intents));
const viewer = { role: "viewer", until: null };

says("send raju the meridio logo", { do: "share", what: "meridio logo", people: ["raju"], ...viewer });
says("Send @raju meridio-logo.png until Friday", { do: "share", what: "meridio-logo.png", people: ["raju"], role: "viewer", until: at(12, 18) });
says("Send the Meridio logo to Raju", { do: "share", what: "meridio logo", people: ["raju"], ...viewer });
says("Find my internship offer letter and share it with Rahul", { do: "share", what: "internship offer letter", people: ["rahul"], ...viewer });
says("Share my project folder with the team until Friday", { do: "share", what: "project folder", people: ["the team"], role: "viewer", until: at(12, 18) });
says("Revoke everyone's access to my financial documents", { do: "revoke", what: "financial documents", people: [] });
says("Organize my college documents by semester", { do: "organize", what: "college documents", by: "semester" });
says("Sell access to my research paper for 2 USDC", { do: "sell", what: "research paper", price: "2", token: "USDC", days: 0 });
says("Check whether this document has been modified", { do: "check", what: "this" });
says("Show me everyone who has access to my personal files", { do: "access", what: "everything" });

says("Hey Meridio, please let Priya and Sam edit the budget sheet for two weeks", {
  do: "share", what: "budget sheet", people: ["priya", "sam"], role: "editor", until: Math.floor(new Date(2026, 11, 29, 10).getTime() / 1000),
});
says("give rahul access to this folder", { do: "share", what: "this", people: ["rahul"], ...viewer });
says("share the pitch deck with rahul, priya and sam as editors", { do: "share", what: "pitch deck", people: ["rahul", "priya", "sam"], role: "editor", until: null });
says("make a link to my resume until 20 december", { do: "link", what: "resume", until: at(12, 20) });
says("Remove Rahul from my project folder", { do: "revoke", what: "project folder", people: ["rahul"] });
says("Revoke everyone from rental papers", { do: "revoke", what: "rental papers", people: [] });
says("revoke Rahul’s access", { do: "revoke", what: "everything", people: ["rahul"] });
says("stop sharing my tax returns", { do: "revoke", what: "tax returns", people: [] });
says("who can open my bank statements?", { do: "access", what: "bank statements" });
says("was my contract changed?", { do: "check", what: "contract" });
says("create a folder called Taxes and share it with rahul", { do: "create", name: "Taxes" }, { do: "share", what: "Taxes", people: ["rahul"], ...viewer });
says("transfer ownership of the design folder to priya", { do: "give", what: "design folder", person: "priya" });
says("delete my old drafts", { do: "delete", what: "old drafts" });
says("Ask Rahul for his photo ID", { do: "request", name: "Photo ID", person: "rahul", until: null });
says("where is my passport scan", { do: "find", what: "passport scan" });
says("sell my photos for 5 xlm", { do: "sell", what: "photos", price: "5", token: "XLM", days: 0 });
says("Ask Rahul for his ID by Friday", { do: "request", name: "ID", person: "rahul", until: at(12, 18) });
says("request the signed lease from priya", { do: "request", name: "Signed lease", person: "priya", until: null });
says("get rahul to send me his passport scan for a week", { do: "request", name: "Passport scan", person: "rahul", until: Math.floor(new Date(2026, 11, 22, 10).getTime() / 1000) });
says("get notes by priya", { do: "find", what: "notes by priya" });
says("the weather is nice");
says("share my terms and conditions with rahul", { do: "share", what: "terms and conditions", people: ["rahul"], ...viewer });

// Times
const on = (month: number, day: number, hours: number, minutes = 0) => Math.floor(new Date(2026, month - 1, day, hours, minutes).getTime() / 1000);
const shared = (until: number) => ({ do: "share", what: "lease", people: ["rahul"], role: "viewer", until });
says("share my lease with rahul until tomorrow 5pm", shared(on(12, 16, 17)));
says("share my lease with rahul until tomorrow at 5:30 pm", shared(on(12, 16, 17, 30)));
says("share my lease with rahul until 5pm", shared(on(12, 15, 17)));
says("share my lease with rahul until 9am", shared(on(12, 16, 9)));
says("share my lease with rahul until friday 17:30", shared(on(12, 18, 17, 30)));
says("Share lease until Friday with rahul", shared(at(12, 18)));
says("share my lease with rahul until Friday before lunch", { ...shared(at(12, 18)), until: null, unclear: "friday before lunch" });
says("share my lease with rahul until 0pm", { ...shared(at(12, 18)), until: null, unclear: "0pm" });
says("send raju the logo for a few days", { do: "share", what: "logo", people: ["raju"], ...viewer, unclear: "for a few days" });
says("sell my notes for 2 USDC for several days", { do: "sell", what: "notes", price: "2", token: "USDC", days: null });
test("one month from January 31 ends on the last day of February", () => {
  const [intent] = understand("share my lease with rahul for one month", new Date(2026, 0, 31, 10));
  assert.deepEqual(intent, shared(on(2, 28, 10)));
});
says("share my lease with rahul until midnight", shared(on(12, 16, 0)));
says("share my lease with rahul until 12/20", shared(at(12, 20)));
says("share my lease with rahul until 20/12/2026", shared(at(12, 20)));
says("share my lease with rahul until 2026-12-31", shared(at(12, 31)));
says("share my lease with rahul for 30 minutes", shared(on(12, 15, 10, 30)));
says("share my lease with rahul for half an hour", shared(on(12, 15, 10, 30)));
says("share my lease with rahul for an hour", shared(on(12, 15, 11)));
says("let rahul see my lease for 2 days", shared(on(12, 17, 10)));
says("share my lease with rahul until the wedding", { do: "share", what: "lease", people: ["rahul"], role: "viewer", until: null, unclear: "the wedding" });
says("share my lease with rahul until 31 june", { do: "share", what: "lease", people: ["rahul"], role: "viewer", until: null, unclear: "31 june" });
says("find notes until chapter 4", { do: "find", what: "notes until chapter 4" });

// Everything else people ask a drive for
for (const text of ["Has anyone changed my rental agreement?", "did somebody edit my rental agreement", "who changed my rental agreement?", "when was my rental agreement last changed"]) {
  says(text, { do: "check", what: "rental agreement" });
}
says("sell my course notes for 2 usdc for a week", { do: "sell", what: "course notes", price: "2", token: "USDC", days: 7 });
says("stop selling my course notes", { do: "unsell", what: "course notes" });
says("rename my lease to Flat 3B Lease", { do: "rename", what: "lease", name: "Flat 3B Lease" });
says("rename this to archive", { do: "rename", what: "this", name: "Archive" });
says("move my passport scan to the travel folder", { do: "move", what: "passport scan", to: "travel folder" });
says("put the invoice in Taxes", { do: "move", what: "invoice", to: "taxes" });
says("create a folder called MIT notes", { do: "create", name: "MIT notes" });
says("extend rahul's access by a week", { do: "extend", what: "everything", people: ["rahul"], more: true, until: on(12, 22, 10) });
says("extend rahul's access to the lease until friday", { do: "extend", what: "lease", people: ["rahul"], more: false, until: at(12, 18) });
says("extend access to my lease for another week", { do: "extend", what: "lease", people: [], more: true, until: on(12, 22, 10) });
says("remove rahul", { do: "delete", what: "rahul", person: true });
says("how many files do I have?", { do: "count" });
says("what can you do?", { do: "help", about: "everything" });
says("upload a file", { do: "help", about: "upload" });
says("undo that", { do: "help", about: "undo" });
