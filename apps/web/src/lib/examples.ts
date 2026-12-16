// What the front page says people can ask for. A test checks that the assistant really understands every one of these.

export const COMMANDS = [
  "Share my project folder with the team until Friday",
  "Revoke everyone’s access to my financial documents",
  "Sell access to my research paper for 2 USDC",
  "Ask Rahul for his passport scan by Friday",
  "Has anyone changed my rental agreement?",
];

export const USE_CASES = [
  { title: "Renting a flat", say: "Share my flat application with Lena until Friday", ends: ["Until", "Friday"], then: "The agent sees your ID and payslips while they decide. On Friday the keys stop, without you chasing anyone." },
  { title: "Seeing a specialist", say: "Let Dr Mehta open my scan results for 2 days", ends: ["Lasts", "2 days"], then: "They read your results before the visit. After two days the keys stop, and nothing stays open in somebody’s inbox." },
  { title: "Collecting paperwork", say: "Ask Rahul for his signed contract by Friday", ends: ["Until", "Friday"], then: "He gets a folder to drop it into, and it lands in your drive encrypted. After Friday he can’t add to it or open it." },
  { title: "Delivering client work", say: "Make a link to the final designs for 7 days", ends: ["Lasts", "7 days"], then: "Your client opens the files without signing up. Later you can hand over the folder itself, and it’s theirs on Stellar." },
  { title: "Selling study notes", say: "Sell my chemistry notes for 2 USDC for 30 days", ends: ["Lasts", "30 days"], then: "A buyer pays and gets in within the same transaction. Co-authors get their share then too, so nobody has to be trusted with the money." },
] as const;
