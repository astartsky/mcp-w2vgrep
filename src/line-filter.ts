import { Transform, TransformCallback } from "node:stream";

// Go's default Scanner needs room for the newline or an EOF check.
export const limit = 65536;
const newline = Buffer.from("\n");

export class LineFilter extends Transform {
  skipped = 0;
  private pending = Buffer.allocUnsafe(limit);
  // At the limit, discard bytes until the next newline.
  private length = 0;

  _transform(chunk: Buffer, _encoding: BufferEncoding, done: TransformCallback) {
    let start = 0;
    // Push consecutive complete lines together, with a copy only for a buffered prefix.
    let output = 0;
    while (start < chunk.length) {
      const end = chunk.indexOf(10, start);
      const stop = end === -1 ? chunk.length : end;
      const size = this.length + stop - start;
      if (size >= limit) {
        if (output < start) this.push(chunk.subarray(output, start));
        if (this.length < limit) this.skipped++;
        this.length = limit;
        output = stop;
      } else if (end === -1) {
        chunk.copy(this.pending, this.length, start);
        this.length = size;
      } else if (this.length) {
        this.push(Buffer.from(this.pending.subarray(0, this.length)));
      }
      if (end === -1) break;
      this.length = 0;
      start = end + 1;
    }
    if (output < start) this.push(chunk.subarray(output, start));
    done();
  }

  _flush(done: TransformCallback) {
    if (this.length === limit) this.push(newline);
    else if (this.length) this.push(this.pending.subarray(0, this.length));
    done();
  }
}
