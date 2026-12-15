import type { FileEntry } from "@meridio/core";
import type { ReadText } from "@meridio/assistant";
import { drive } from "../app.tsx";

const BIGGEST = 10 * 1024 * 1024;
const PAGES = 15;

/** The words inside a file, read on this device. Pictures and other files without text are found by their name. */
export const readText: ReadText = async (file) => {
  const read = readerFor(file);
  return read && file.size <= BIGGEST ? read(await drive.download(file)) : "";
};

function readerFor({ name, type }: FileEntry): ((blob: Blob) => Promise<string>) | undefined {
  if (type === "application/pdf" || /\.pdf$/i.test(name)) return readPdf;
  if (/\.(docx|pptx)$/i.test(name)) return readOffice;
  if (type.startsWith("text/") || /\.(txt|md|csv|json|html?|rtf|xml|ya?ml|log)$/i.test(name)) return (blob) => blob.text();
  return undefined;
}

async function readPdf(blob: Blob): Promise<string> {
  const [pdf, worker] = await Promise.all([import("pdfjs-dist"), import("pdfjs-dist/build/pdf.worker.min.mjs?url")]);
  pdf.GlobalWorkerOptions.workerSrc = worker.default;
  const opening = pdf.getDocument({ data: await blob.arrayBuffer() });
  try {
    const book = await opening.promise;
    const pages = Array.from({ length: Math.min(book.numPages, PAGES) }, async (_, i) => {
      const { items } = await (await book.getPage(i + 1)).getTextContent();
      return items.map((item) => ("str" in item ? item.str : "")).join(" ");
    });
    return (await Promise.all(pages)).join("\n");
  } finally {
    await opening.destroy();
  }
}

/** Word and PowerPoint files are zipped XML. */
async function readOffice(blob: Blob): Promise<string> {
  const { unzipSync, strFromU8 } = await import("fflate");
  const parts = unzipSync(new Uint8Array(await blob.arrayBuffer()), { filter: ({ name, originalSize }) => /^(?:word\/document|ppt\/slides\/slide\d+)\.xml$/.test(name) && originalSize < 5 * BIGGEST });
  return Object.values(parts)
    .map((part) => new DOMParser().parseFromString(strFromU8(part).replace(/<\/(?:w|a):p>/g, "$& "), "text/xml").documentElement.textContent ?? "")
    .join("\n");
}
