import { basename } from "node:path";
import { limit } from "./line-filter.js";

/**
 * Interface representing a location where a match was found
 */
export interface MatchLocation {
  file: string;
  line: number;
  context: string;
}

/**
 * Interface representing a search match result from w2vgrep
 */
export interface SearchMatch {
  similarity: number;
  line: number;
  match: string;
  context: string[];
  locations?: MatchLocation[];
}

/**
 * Removes ANSI escape codes from a string.
 * ANSI codes are used for terminal coloring/formatting (e.g., \x1b[31m for red).
 *
 * @param str - The string potentially containing ANSI escape codes
 * @returns The string with all ANSI escape codes removed
 */
export function stripAnsi(str: string): string {
  return str.replace(/\x1b\[[0-9;]*m/g, "");
}

// With context disabled each block contains one numbered line.
export function parseW2vgrepOutput(output: string): SearchMatch[] {
  const matches: SearchMatch[] = [];
  for (const block of stripAnsi(output).split("\n--\n")) {
    const [header, line] = block.split("\n");
    const similarity = header.match(/^Similarity: ([\d.]+)$/);
    const numbered = line?.match(/^(\d+): (.*)$/s);
    if (!similarity || !numbered) continue;
    matches.push({
      similarity: Number(similarity[1]),
      line: Number(numbered[1]),
      match: numbered[2],
      context: [line],
    });
  }
  return matches;
}

/**
 * Expands tilde (~) to home directory in a path.
 *
 * @param filePath - Path that may contain ~ at the beginning
 * @returns Path with ~ expanded to home directory
 */
export function expandTilde(filePath: string): string {
  if (filePath.startsWith("~/")) {
    return filePath.replace("~", process.env.HOME || "");
  }
  if (filePath === "~") {
    return process.env.HOME || "";
  }
  return filePath;
}

/**
 * Converts an absolute file path to a relative path based on a base directory.
 *
 * @param filePath - The absolute file path to convert
 * @param basePath - The base directory path to make the path relative to
 * @returns The relative path if filePath starts with basePath, otherwise the original filePath
 */
export function relativePath(filePath: string, basePath: string): string {
  // Handle exact match
  if (filePath === basePath) {
    return "";
  }
  const base = basePath.endsWith("/") ? basePath : basePath + "/";
  if (filePath.startsWith(base)) {
    return filePath.slice(base.length);
  }
  return filePath;
}

// ripgrep sends text that is not valid UTF-8 as base64 bytes.
function toBuffer(value: { text?: string; bytes?: string }): Buffer {
  return value.text !== undefined ? Buffer.from(value.text) : Buffer.from(value.bytes ?? "", "base64");
}

// ripgrep merges overlapping context windows. Keep each matching line and
// reconstruct its own window from the numbered lines in the same file.
export function parseRipgrepOutput(output: string, basePath: string, context: number, match: string): MatchLocation[] {
  const locations: MatchLocation[] = [];
  const lines = new Map<number, string>();
  const matches: number[] = [];
  for (const event of output.split("\n")) {
    if (!event) continue;
    const { type, data } = JSON.parse(event);
    if (type === "begin") {
      // A read error can end the previous file without an "end" event.
      lines.clear();
      matches.length = 0;
    }
    if (type === "match" || type === "context") {
      const raw = toBuffer(data.lines);
      const size = raw.at(-1) === 10 ? raw.length - 1 : raw.length;
      // A skipped line, such as an embedded image, would flood the response.
      const line = size >= limit ? `[${size} bytes omitted]` : raw.toString().replace(/\r?\n?$/, "");
      lines.set(data.line_number, line);
      if (type === "match" && line === match) matches.push(data.line_number);
    }
    if (type === "end") {
      const file = relativePath(toBuffer(data.path).toString(), basePath) || basename(basePath);
      for (const line of matches) {
        const window: string[] = [];
        let start = line;
        while (start > line - context && lines.has(start - 1)) start--;
        for (let n = start; n <= line + context && lines.has(n); n++) {
          window.push(lines.get(n)!);
        }
        locations.push({ file, line, context: window.join("\n") });
      }
    }
  }
  return locations;
}
