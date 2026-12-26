import { Readable } from "node:stream";
import { expect, it } from "vitest";
import { LineFilter } from "../src/line-filter.js";

it("counts bytes across chunk boundaries and preserves short lines verbatim", async () => {
  const short = Buffer.alloc(65534, 0xff);
  const chunks = [
    Buffer.from("start\n"), short, Buffer.from("\r"), Buffer.from("\n"),
    Buffer.alloc(65535), Buffer.from("\r"), Buffer.from("\nnext\n"),
    Buffer.alloc(65535), Buffer.from("x"), Buffer.alloc(200000), Buffer.from("\n"),
    Buffer.from("end"),
  ];
  const filter = new LineFilter();
  const output = [];
  for await (const chunk of Readable.from(chunks).pipe(filter)) output.push(chunk);
  expect(filter.skipped).toBe(2);
  expect(Buffer.concat(output).equals(Buffer.concat([
    Buffer.from("start\n"), short, Buffer.from("\r\n\nnext\n\nend"),
  ]))).toBe(true);
});
