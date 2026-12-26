import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { search } from "../src/search.js";

let dir: string;
let marker: string;
let params: Record<string, unknown>;

function call(overrides: Record<string, unknown> = {}) {
  return search({
    method: "tools/call",
    params: { name: "semantic_search", arguments: { ...params, ...overrides } },
  });
}

function args(program: string): string[] {
  return JSON.parse(readFileSync(join(dir, program + ".args"), "utf8"));
}

beforeEach(() => {
  dir = mkdtempSync(resolve(".search-test-"));
  marker = dir + ".marker";
  params = { query: "fear", model_path: "english.bin", path: dir, context: 0 };
  writeFileSync(join(dir, "package.json"), '{"type":"commonjs"}');
  writeFileSync(join(dir, "test.md"), "fear\n");
  vi.stubEnv("PATH", dir + ":" + process.env.PATH);
  vi.stubEnv("W2VGREP_PATH", join(dir, "w2vgrep"));
  vi.stubEnv("FAKE_DIR", dir);
  const script = `#!/usr/bin/env node
const fs = require("node:fs");
const name = require("node:path").basename(process.argv[1]);
const dir = process.env.FAKE_DIR;
const args = process.argv.slice(2);
fs.writeFileSync(dir + "/" + name + ".args", JSON.stringify(args));
if (name === "w2vgrep") {
  if (process.env.FAIL) {
    console.error("Error loading full model: missing");
    process.exit(1);
  }
  const data = fs.readFileSync(0, "utf8");
  fs.writeFileSync(dir + "/size", String(data.length));
  if (data) console.log("Similarity: 1.0000\\n1: " + (process.env.MATCH || "fear"));
} else if (process.env.RG_FAIL) {
  process.exit(2);
} else {
  console.log(args.at(-1) + "/test.md:1:fear");
}
`;
  for (const name of ["w2vgrep", "rg"]) {
    writeFileSync(join(dir, name), script, { mode: 0o755 });
  }
});

afterEach(() => {
  vi.unstubAllEnvs();
  rmSync(dir, { recursive: true, force: true });
  rmSync(marker, { force: true });
});

it.each(["query", "model_path", "glob", "path", "match"])("passes %s literally", async (key) => {
  const target = marker.split("/").at(-1);
  const value = 'fear$(touch ' + target + ')`touch ' + target + '`; "quoted"';
  const literal = key === "match" ? value : value + "\nnext";
  const argument = key === "path" ? join(dir, literal) : literal;
  if (key === "path") {
    mkdirSync(argument);
    writeFileSync(join(argument, "test.md"), "fear\n");
  }
  if (key === "glob") writeFileSync(join(dir, literal), "fear\n");
  if (key === "match") vi.stubEnv("MATCH", literal);
  const result = await call(key === "match" ? {} : { [key]: argument });
  expect(existsSync(marker)).toBe(false);
  expect(result.isError, result.content[0].text).toBeFalsy();
  const argv = args(key === "query" || key === "model_path" ? "w2vgrep" : "rg");
  const prefix = { model_path: "--model_path=", glob: "--glob=" }[key] ?? "";
  expect(argv).toContain(prefix + argument);
});

it("protects leading dashes in options, positional arguments and matched text", async () => {
  const path = "-search-" + dir.split("/").at(-1);
  mkdirSync(path);
  try {
    writeFileSync(join(path, "-file.md"), "fear\n");
    vi.stubEnv("MATCH", "-match");
    await call({ path, glob: "-*.md", query: "--help", model_path: "-model.bin", threshold: -0.1 });
    expect(args("w2vgrep")).toContain("--model_path=-model.bin");
    expect(args("w2vgrep").slice(-2)).toEqual(["--", "--help"]);
    expect(args("rg").slice(-4)).toEqual(["-e", "-match", "--", "./" + path]);
    expect(args("rg")).toContain("--glob=-*.md");
  } finally {
    rmSync(path, { recursive: true });
  }
});

it.each(["query", "model_path", "path", "glob", "context", "threshold", "recursive", "ignore_case"])(
  "rejects the wrong type for %s before running commands",
  async (key) => {
    const value = ["context", "threshold", "recursive", "ignore_case"].includes(key)
      ? "$(touch " + marker + ")" : 42;
    const result = await call({ [key]: value });
    expect(existsSync(marker)).toBe(false);
    expect(result.isError).toBe(true);
    expect(existsSync(join(dir, "w2vgrep.args"))).toBe(false);
  }
);

it("streams large input and returns locations", async () => {
  writeFileSync(join(dir, "test.md"), "fear\n".repeat(11 * 1024 * 1024));
  const result = await call();
  expect(Number(readFileSync(join(dir, "size"), "utf8"))).toBe(55 * 1024 * 1024);
  expect(JSON.parse(result.content[0].text)).toMatchObject({
    total: 1, matches: [{ match: "fear", locations: [{ file: "test.md", line: 1 }] }],
  });
});

it("distinguishes empty results from a model error", async () => {
  const empty = await call({ glob: "*.txt" });
  expect(JSON.parse(empty.content[0].text).total).toBe(0);
  vi.stubEnv("FAIL", "1");
  const error = await call();
  expect(error.isError).toBe(true);
  expect(error.content[0].text).toContain("Error loading full model: missing");
});

it("keeps matches when a file is unreadable or a location lookup fails", async () => {
  // A fake cat fails after printing, also when the tests run as root.
  writeFileSync(join(dir, "cat"), "#!/bin/sh\n/bin/cat \"$@\"\necho 'cat: denied' >&2\nexit 1\n", { mode: 0o755 });
  vi.stubEnv("RG_FAIL", "1");
  const partial = await call();
  expect(partial.isError, partial.content[0].text).toBeFalsy();
  expect(JSON.parse(partial.content[0].text)).toMatchObject({ total: 1, matches: [{ match: "fear", locations: [] }] });
  writeFileSync(join(dir, "test.md"), "");
  const nothing = await call();
  expect(nothing.isError).toBe(true);
  expect(nothing.content[0].text).toContain("cat: denied");
});

it("limits the error text collected from unreadable files", async () => {
  writeFileSync(join(dir, "test.md"), "");
  writeFileSync(join(dir, "cat"), "#!/bin/sh\nhead -c 3000000 /dev/zero | tr '\\0' x >&2\nexit 1\n", { mode: 0o755 });
  const result = await call();
  expect(result.isError).toBe(true);
  expect(result.content[0].text.length).toBeLessThan(5000);
});
