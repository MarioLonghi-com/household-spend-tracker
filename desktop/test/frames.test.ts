import { describe, expect, it, vi } from "vitest";
import { encode, FrameReader } from "../src/frames";

describe("the frames (#319)", () => {
  it("a message split anywhere comes back whole, accents and all", () => {
    const body = Buffer.from("Café Ñandú — Göteborg", "utf8");
    const wire = Buffer.concat([encode({ id: 7, status: 200 }, body), encode({ id: 8, status: 204 })]);
    for (let cut = 1; cut < wire.length; cut += 1) {
      const reader = new FrameReader();
      const got = [...reader.push(wire.subarray(0, cut)), ...reader.push(wire.subarray(cut))];
      expect(got.map((m) => [m.head.id, m.body.toString("utf8")])).toEqual([
        [7, "Café Ñandú — Göteborg"],
        [8, ""],
      ]);
    }
  });

  it("is the length-prefixed layout the Python side reads", () => {
    const wire = encode({ id: 1 }, Buffer.from("ab"));
    const head = Buffer.from(JSON.stringify({ id: 1 }));
    expect(wire.readUInt32BE(0)).toBe(head.length);
    expect(wire.subarray(4, 4 + head.length).toString()).toBe('{"id":1}');
    expect(wire.readUInt32BE(4 + head.length)).toBe(2);
    expect(wire.subarray(8 + head.length).toString()).toBe("ab");
  });

  it("a message arriving a byte at a time, with others behind it, comes back whole", () => {
    const wire = Buffer.concat([
      encode({ id: 7, status: 200 }, Buffer.from("first")),
      encode({ id: 8, status: 204 }),
      encode({ id: 9, status: 200 }, Buffer.from("third")),
    ]);
    const reader = new FrameReader();
    const got = [...wire].flatMap((byte) => reader.push(Buffer.from([byte])));
    expect(got.map((m) => [m.head.id, m.body.toString()])).toEqual([[7, "first"], [8, ""], [9, "third"]]);
  });

  it("copies a large body about once, however many pieces it arrives in", () => {
    // Counted rather than timed: joining the pieces as each arrived copied
    // everything so far every time, 200 times the body for these.
    let copied = 0;
    const concat = vi.spyOn(Buffer, "concat").mockImplementation((list, total) => {
      const size = total ?? list.reduce((sum, one) => sum + one.length, 0);
      const joined = Buffer.alloc(size);
      let at = 0;
      for (const one of list) {
        joined.set(one, at);
        at += one.length;
      }
      copied += size;
      return joined;
    });
    const copy = vi.spyOn(Buffer.prototype, "copy").mockImplementation(function (this: Buffer, ...args: unknown[]) {
      const [target, at = 0, from = 0, to = this.length] = args as [Uint8Array, number?, number?, number?];
      const part = this.subarray(from, Math.min(to, from + target.length - at));
      target.set(part, at);
      copied += part.length;
      return part.length;
    });
    try {
      const piece = 1024;
      const pieces = 400;
      const body = Buffer.alloc(piece * pieces, 7);
      const wire = encode({ id: 5 }, body);
      copied = 0;
      const reader = new FrameReader();
      const got = [];
      for (let at = 0; at < wire.length; at += piece) got.push(...reader.push(wire.subarray(at, at + piece)));
      expect(got).toHaveLength(1);
      expect(got[0].body.equals(body)).toBe(true);
      expect(copied).toBeLessThan(3 * body.length);
    } finally {
      concat.mockRestore();
      copy.mockRestore();
    }
  });

  it("does not hand back a body whose bytes a later chunk reuses", () => {
    const reader = new FrameReader();
    const chunk = Buffer.from(encode({ id: 3 }, Buffer.from("first")));
    const [message] = reader.push(chunk);
    chunk.fill(0);
    expect(message.body.toString()).toBe("first");
  });
});
