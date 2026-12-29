/**
 * PDFs waiting to be downloaded. A tool result can't carry a file to the person, so the MCP
 * server answers with a link and the PDF waits here, in memory, for a few minutes.
 *
 * This is the only place where the server holds personal data after answering a request, so it
 * is kept small: nothing touches the disk, each PDF is erased when its time is up, and the only
 * way to reach one is a link with 192 random bits that is never logged.
 */
import { randomBytes } from "node:crypto";

export interface Download { name: string; pdf: Buffer }

export class Downloads {
  private readonly items = new Map<string, Download & { until: number }>();
  private bytes = 0;
  private readonly ttlMs: number;
  private readonly maxBytes: number;
  private readonly now: () => number;
  constructor(o: { ttlMs?: number; maxBytes?: number; now?: () => number } = {}) {
    this.ttlMs = o.ttlMs ?? 15 * 60_000;
    this.maxBytes = o.maxBytes ?? 50 * 1024 * 1024;
    this.now = o.now ?? Date.now;
  }

  get minutes(): number {
    return Math.floor(this.ttlMs / 60_000);
  }

  /** Keeps a PDF and returns the secret part of its link. When memory is short, the oldest goes first. */
  add(item: Download): string {
    const token = randomBytes(24).toString("base64url");
    this.items.set(token, { ...item, until: this.now() + this.ttlMs });
    this.bytes += item.pdf.length;
    for (const oldest of this.items.keys()) {
      if (this.bytes <= this.maxBytes || oldest === token) break;
      this.delete(oldest);
    }
    setTimeout(() => this.delete(token), this.ttlMs).unref(); // erased even if nobody asks for it again
    return token;
  }

  get(token: string): Download | null {
    const item = this.items.get(token);
    if (!item) return null;
    if (this.now() < item.until) return item;
    this.delete(token);
    return null;
  }

  private delete(token: string) {
    const item = this.items.get(token);
    if (item && this.items.delete(token)) this.bytes -= item.pdf.length;
  }
}
