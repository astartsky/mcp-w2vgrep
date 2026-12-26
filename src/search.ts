import type { CallToolRequest } from "@modelcontextprotocol/sdk/types.js";
import { execFile, execFileSync, spawn } from "node:child_process";
import { pipeline } from "node:stream/promises";
import { promisify } from "node:util";
import { expandTilde, MatchLocation, parseRipgrepOutput, parseW2vgrepOutput } from "./utils.js";

const run = promisify(execFile);
const maxBuffer = 10 * 1024 * 1024;

interface SearchParams {
  query: string;
  path?: string;
  model_path: string;
  threshold?: number;
  recursive?: boolean;
  glob?: string;
  context?: number;
  ignore_case?: boolean;
}

function validate(params: Record<string, unknown> | undefined): asserts params is SearchParams & Record<string, unknown> {
  if (!params) throw new Error("Missing search arguments");
  for (const key of ["query", "model_path"]) {
    if (typeof params[key] !== "string") throw new Error(key + " must be a string");
  }
  for (const key of ["path", "glob"]) {
    if (params[key] !== undefined && typeof params[key] !== "string") {
      throw new Error(key + " must be a string");
    }
  }
  for (const key of ["recursive", "ignore_case"]) {
    if (params[key] !== undefined && typeof params[key] !== "boolean") {
      throw new Error(key + " must be a boolean");
    }
  }
  if (params.threshold !== undefined && !Number.isFinite(params.threshold)) {
    throw new Error("threshold must be a finite number");
  }
  if (params.context !== undefined && (!Number.isInteger(params.context) || Number(params.context) < 0)) {
    throw new Error("context must be a non-negative integer");
  }
}

async function runW2vgrepRecursive(binary: string, args: string[], path: string, glob: string) {
  // Stream file contents without buffering the corpus or interpreting filenames.
  // Keep the script constant and pass filenames as positional arguments.
  // Only add a separator when the last line has no newline.
  const concatenate = `
    status=0
    for file do
      cat "$file" || status=1
      if [ -n "$(tail -c 1 "$file")" ]; then printf '\\n'; fi
    done
    exit "$status"
  `;
  const files = spawn("find", [path, "-name", glob, "-type", "f", "-exec", "sh", "-c", concatenate, "sh", "{}", "+"], {
    stdio: ["ignore", "pipe", "pipe"],
  });
  const found = new Promise<void>((resolve, reject) => {
    let stderr = "";
    // Keep reading so the pipe never blocks, but retain only the first messages.
    files.stderr.on("data", chunk => { stderr = (stderr + chunk).slice(0, 4096); });
    files.on("error", reject);
    files.on("close", code => {
      if (code === 0) resolve();
      else reject(new Error(stderr.trim() || "find failed"));
    });
  });
  const grep = run(binary, args, { maxBuffer: 5 * maxBuffer });
  const input = pipeline(files.stdout, grep.child.stdin!);
  const [output, status, stream] = await Promise.allSettled([grep, found, input]);
  // A model error can also break the input pipe. Report the original error first.
  if (output.status === "rejected") throw output.reason;
  if (stream.status === "rejected") throw stream.reason;
  if (status.status === "rejected") {
    // One unreadable file must not hide the matches found in the others.
    if (!output.value.stdout) throw status.reason;
    console.error("Some files were not searched:", status.reason.message);
  }
  return output.value.stdout;
}

function findMatchLocations(match: string, path: string, glob: string | undefined, context: number): MatchLocation[] {
  // Search the same files and count lines the same way as find and w2vgrep.
  const args = ["--json", "--no-ignore", "--hidden", "--text", "-C", String(context)];
  // ripgrep rejects a carriage return in the pattern when --crlf is set.
  // The parser compares whole lines, -x only reduces the output.
  if (!match.includes("\r")) args.push("--crlf", "-x");
  if (glob) args.push("--glob=" + glob);
  let pattern = match;
  if (match.includes("\ufffd")) {
    // Decoding w2vgrep output turned bytes that are not valid UTF-8 into U+FFFD.
    pattern = match
      .replace(/[\\^$.|?*+()[\]{}]/g, "\\$&")
      .replaceAll("\ufffd", "(?-u:[\\x80-\\xff]{1,3})");
  } else {
    args.push("-F");
  }
  args.push("-e", pattern, "--", path);
  try {
    const result = execFileSync("rg", args, { encoding: "utf8", maxBuffer, stdio: "pipe" });
    return parseRipgrepOutput(result, path, context, match);
  } catch (error) {
    // Status 1 means no match. After any other failure the match itself is
    // still valid, so return it without locations.
    if ((error as { status?: number }).status !== 1) {
      console.error("Could not locate a match:", (error as Error).message);
    }
    return [];
  }
}

export async function search(request: CallToolRequest) {
  if (request.params.name !== "semantic_search") {
    return { content: [{ type: "text", text: `Unknown tool: ${request.params.name}` }], isError: true };
  }

  try {
    const params = request.params.arguments;
    validate(params);
    const binary = process.env.W2VGREP_PATH || "w2vgrep";
    const modelPath = expandTilde(params.model_path);
    const path = expandTilde(params.path || "/search");
    // find treats leading dashes and expression tokens as predicates.
    const searchPath = /^[-(!]/.test(path) ? "./" + path : path;
    const context = params.context ?? 2;
    const pattern = params.glob || "*.md";
    const args = ["--model_path=" + modelPath, "-n", "-C", "0"];
    if (params.threshold !== undefined) args.push("--threshold=" + params.threshold);
    if (params.ignore_case) args.push("-i");
    args.push("--", params.query);

    const recursive = params.recursive ?? true;
    const result = recursive
      ? await runW2vgrepRecursive(binary, args, searchPath, pattern)
      : (await run(binary, [...args, searchPath], { maxBuffer })).stdout;
    const allMatches = parseW2vgrepOutput(result);
    for (const match of allMatches) {
      match.locations = findMatchLocations(match.match, searchPath, recursive ? pattern : undefined, context);
    }

    // Sort by similarity descending
    allMatches.sort((a, b) => b.similarity - a.similarity);

    const response = {
      query: params.query,
      total: allMatches.length,
      matches: allMatches,
    };

    return { content: [{ type: "text", text: JSON.stringify(response, null, 2) }] };
  } catch (error: unknown) {
    const errorMessage = error instanceof Error ? error.message : String(error);
    return { content: [{ type: "text", text: `Error: ${errorMessage}` }], isError: true };
  }
}
