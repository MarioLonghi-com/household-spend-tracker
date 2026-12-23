/**
 * The shell's half of the wire format in `app/desktop/stdio_adapter.py` (#319).
 *
 * Frames of a 4-byte big-endian length and that many bytes. A request or an
 * answer is two frames: a JSON head, then the body. Heads carry an `id`, so
 * answers can arrive in any order; id 0 is the backend talking about itself
 * (`upgrading`, `ready`, `stopped`, `restored`).
 */

export type Head = { id: number; [key: string]: unknown };
export type Message = { head: Head; body: Buffer };

export function encode(head: Head, body: Buffer = Buffer.alloc(0)): Buffer {
  const raw = Buffer.from(JSON.stringify(head), "utf8");
  const lengths = Buffer.alloc(8);
  lengths.writeUInt32BE(raw.length, 0);
  lengths.writeUInt32BE(body.length, 4);
  return Buffer.concat([lengths.subarray(0, 4), raw, lengths.subarray(4), body]);
}

/** Collects bytes as they arrive and hands back each complete message. */
export class FrameReader {
  //: The chunks not read yet, and how many bytes they hold between them. Kept
  //: apart until a frame is whole: joining them as each one arrived copied
  //: everything so far every time, half a minute for a 100 MB backup.
  private chunks: Buffer[] = [];
  private held = 0;
  //: The length of the frame arriving, once its four bytes are here.
  private expected: number | null = null;
  private head: Head | null = null;

  /** Takes the next `size` bytes, in a copy of their own. */
  private take(size: number): Buffer {
    const taken = Buffer.allocUnsafe(size);
    let at = 0;
    let used = 0;
    while (at < size) {
      const chunk = this.chunks[used];
      const copied = chunk.copy(taken, at, 0, size - at);
      at += copied;
      if (copied < chunk.length) this.chunks[used] = chunk.subarray(copied);
      else used += 1;
    }
    this.chunks.splice(0, used);
    this.held -= size;
    return taken;
  }

  push(chunk: Buffer): Message[] {
    if (chunk.length) this.chunks.push(chunk);
    this.held += chunk.length;
    const done: Message[] = [];
    for (;;) {
      if (this.expected === null) {
        if (this.held < 4) break;
        this.expected = this.take(4).readUInt32BE(0);
      }
      if (this.held < this.expected) break;
      const frame = this.take(this.expected);
      this.expected = null;
      if (this.head === null) {
        this.head = JSON.parse(frame.toString("utf8")) as Head;
      } else {
        done.push({ head: this.head, body: frame });
        this.head = null;
      }
    }
    return done;
  }
}
