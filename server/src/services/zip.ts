/**
 * A small ZIP writer: files are added one after another and written straight to disk, so an archive with many
 * attachments never sits in memory as a whole. Plain ZIP without the 64-bit extension, which every unpacker reads;
 * `full()` tells the caller to stop before the format's 4 GB limit.
 */
import fs from 'node:fs';
import zlib from 'node:zlib';

type Entry = { name: Buffer; crc: number; packed: number; size: number; offset: number; method: number };
const LIMIT = 3.5 * 1024 ** 3;
const MAX_ENTRIES = 60_000;

export class ZipWriter {
  private fd: number;
  private entries: Entry[] = [];
  private offset = 0;
  private stamp: { time: number; date: number };

  constructor(file: string, at = new Date()) {
    this.fd = fs.openSync(file, 'w');
    this.stamp = {
      time: (at.getHours() << 11) | (at.getMinutes() << 5) | (at.getSeconds() >> 1),
      date: ((Math.max(1980, at.getFullYear()) - 1980) << 9) | ((at.getMonth() + 1) << 5) | at.getDate(),
    };
  }

  /** True when another file of the given size might not fit any more. */
  full(size = 0): boolean {
    return this.offset + size > LIMIT || this.entries.length >= MAX_ENTRIES;
  }

  add(name: string, data: Buffer | string): void {
    const raw = typeof data === 'string' ? Buffer.from(data, 'utf8') : data;
    const deflated = zlib.deflateRawSync(raw);
    // Already compressed files (PDF, images, office documents) are stored as they are.
    const method = deflated.length < raw.length ? 8 : 0;
    const body = method ? deflated : raw;
    const e: Entry = {
      name: Buffer.from(name, 'utf8'),
      crc: zlib.crc32(raw),
      packed: body.length,
      size: raw.length,
      offset: this.offset,
      method,
    };
    const h = Buffer.alloc(30);
    h.writeUInt32LE(0x04034b50, 0);
    h.writeUInt16LE(20, 4);
    h.writeUInt16LE(0x0800, 6);
    h.writeUInt16LE(method, 8);
    h.writeUInt16LE(this.stamp.time, 10);
    h.writeUInt16LE(this.stamp.date, 12);
    h.writeUInt32LE(e.crc, 14);
    h.writeUInt32LE(e.packed, 18);
    h.writeUInt32LE(e.size, 22);
    h.writeUInt16LE(e.name.length, 26);
    for (const part of [h, e.name, body]) {
      fs.writeSync(this.fd, part);
      this.offset += part.length;
    }
    this.entries.push(e);
  }

  /** Writes the directory and closes the file. */
  end(): void {
    const start = this.offset;
    for (const e of this.entries) {
      const c = Buffer.alloc(46);
      c.writeUInt32LE(0x02014b50, 0);
      c.writeUInt16LE(20, 4);
      c.writeUInt16LE(20, 6);
      c.writeUInt16LE(0x0800, 8);
      c.writeUInt16LE(e.method, 10);
      c.writeUInt16LE(this.stamp.time, 12);
      c.writeUInt16LE(this.stamp.date, 14);
      c.writeUInt32LE(e.crc, 16);
      c.writeUInt32LE(e.packed, 20);
      c.writeUInt32LE(e.size, 24);
      c.writeUInt16LE(e.name.length, 28);
      c.writeUInt32LE(e.offset, 42);
      for (const part of [c, e.name]) {
        fs.writeSync(this.fd, part);
        this.offset += part.length;
      }
    }
    const end = Buffer.alloc(22);
    end.writeUInt32LE(0x06054b50, 0);
    end.writeUInt16LE(this.entries.length, 8);
    end.writeUInt16LE(this.entries.length, 10);
    end.writeUInt32LE(this.offset - start, 12);
    end.writeUInt32LE(start, 16);
    fs.writeSync(this.fd, end);
    fs.closeSync(this.fd);
  }
}
