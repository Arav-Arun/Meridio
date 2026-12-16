// ZIP32 with stored entries and data descriptors. Decrypted bytes stay on this device.

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

function crc32(data: Uint8Array, previous = 0): number {
  let c = previous ^ 0xffffffff;
  for (let i = 0; i < data.length; i++) c = CRC_TABLE[(c ^ data[i]!) & 0xff]! ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function dosTime(d: Date) {
  return {
    time: (d.getHours() << 11) | (d.getMinutes() << 5) | Math.floor(d.getSeconds() / 2),
    date: ((d.getFullYear() - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate(),
  };
}

/** One name that can't climb out of its folder or break a file system. */
const safe = (raw: string): string => raw.trim().replace(/[\\/:*?"<>|\u0000-\u001f]/g, "_").replace(/^\.+/, "_").trim() || "file";

/** Makes paths unique and safe inside the archive. */
function safePath({ name: raw, path = [] }: ZipFile, seen: Set<string>): string {
  const base = [...path, raw].map(safe).join("/");
  const dot = base.lastIndexOf(".") > base.lastIndexOf("/") + 1 ? base.lastIndexOf(".") : -1;
  let name = base;
  for (let i = 1; seen.has(name.toLowerCase()); i++) {
    name = dot > 0 ? `${base.slice(0, dot)} (${i})${base.slice(dot)}` : `${base} (${i})`;
  }
  seen.add(name.toLowerCase());
  return name;
}

type ZipFile = { name: string; path?: string[]; chunks: AsyncIterable<Uint8Array> };
type Sink = (data: Uint8Array) => Promise<void>;

/** Write the central directory last so neither a file nor its checksum needs to be buffered. */
async function writeZip(files: AsyncIterable<ZipFile>, write: Sink, when = new Date()) {
  const enc = new TextEncoder();
  const { time, date } = dosTime(when);
  const seen = new Set<string>();
  const central: Uint8Array[] = [];
  let offset = 0;
  for await (const file of files) {
    const name = enc.encode(safePath(file, seen));
    if (name.length > 65535 || seen.size >= 65535) throw new Error("Too many entries or a file name is too long for ZIP.");
    let crc = 0;
    let size = 0;
    const local = new DataView(new ArrayBuffer(30));
    local.setUint32(0, 0x04034b50, true);
    local.setUint16(4, 20, true);
    local.setUint16(6, 0x0808, true); // UTF-8 names, sizes and CRC follow the data
    local.setUint16(8, 0, true); // stored
    local.setUint16(10, time, true);
    local.setUint16(12, date, true);
    local.setUint16(26, name.length, true);
    await write(new Uint8Array(local.buffer));
    await write(name);
    for await (const data of file.chunks) {
      size += data.length;
      if (offset + 30 + name.length + size + 16 >= 0xffffffff) throw new Error("This ZIP exceeds 4 GiB.");
      crc = crc32(data, crc);
      await write(data);
    }
    const descriptor = new DataView(new ArrayBuffer(16));
    descriptor.setUint32(0, 0x08074b50, true);
    descriptor.setUint32(4, crc, true);
    descriptor.setUint32(8, size, true);
    descriptor.setUint32(12, size, true);
    await write(new Uint8Array(descriptor.buffer));

    const c = new DataView(new ArrayBuffer(46));
    c.setUint32(0, 0x02014b50, true);
    c.setUint16(4, 20, true);
    c.setUint16(6, 20, true);
    c.setUint16(8, 0x0808, true);
    c.setUint16(10, 0, true);
    c.setUint16(12, time, true);
    c.setUint16(14, date, true);
    c.setUint32(16, crc, true);
    c.setUint32(20, size, true);
    c.setUint32(24, size, true);
    c.setUint16(28, name.length, true);
    c.setUint32(42, offset, true);
    central.push(new Uint8Array(c.buffer), name);
    offset += 30 + name.length + size + 16;
  }

  const centralSize = central.reduce((n, p) => n + p.length, 0);
  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true);
  end.setUint16(8, seen.size, true);
  end.setUint16(10, seen.size, true);
  end.setUint32(12, centralSize, true);
  end.setUint32(16, offset, true);
  if (offset + centralSize + 22 >= 0xffffffff) throw new Error("This ZIP exceeds 4 GiB.");
  for (const part of central) await write(part);
  await write(new Uint8Array(end.buffer));
}

export async function zipBlob(files: AsyncIterable<ZipFile>, when = new Date()): Promise<Blob> {
  const parts: BlobPart[] = [];
  await writeZip(files, async (part) => { parts.push(new Blob([part as BlobPart])); }, when);
  return new Blob(parts, { type: "application/zip" });
}
