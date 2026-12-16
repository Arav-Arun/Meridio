// What the front page says people can ask for. A test checks that the assistant really understands every one of these.

export const COMMANDS = [
  "Share my project folder with the team until Friday",
  "Revoke everyone’s access to my financial documents",
  "Sell access to my research paper for 2 USDC",
  "Ask @rahul for his passport scan by Friday",
  "Has anyone changed my rental agreement?",
];

export const USE_CASES = [
  { picture: "flat", title: "Renting a flat", say: "Share my flat application with @lena until Friday", ends: ["Until", "Friday"], gets: "lena can read Flat application", then: "The agent sees your ID and payslips while they decide. On Friday the keys stop, without you chasing anyone." },
  { picture: "doctor", title: "Seeing a specialist", say: "Let @dr-mehta open my scan results for 2 days", ends: ["Lasts", "2 days"], gets: "dr-mehta can read Scan results", then: "They read your results before the visit. After two days, nothing stays open in somebody’s inbox." },
  { picture: "paperwork", title: "Collecting paperwork", say: "Ask @rahul for his signed contract by Friday", ends: ["Until", "Friday"], gets: "rahul can add a signed contract", then: "Rahul gets a folder to drop it into, and it arrives in your drive encrypted." },
  { picture: "delivery", title: "Delivering client work", say: "Make a link to the final designs for 7 days", ends: ["Lasts", "7 days"], gets: "Anyone with the link can read Final designs", then: "Your client opens the files without signing up. Later you can hand over the folder itself." },
  { picture: "notes", title: "Selling study notes", say: "Sell my chemistry notes for 2 USDC for 30 days", ends: ["Lasts", "30 days"], gets: "Buyers pay 2 USDC and read Chemistry notes", then: "Paying and getting in are one Stellar transaction, and co-authors get their share in it too." },
] as const;
