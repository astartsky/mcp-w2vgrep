import { describe, it, expect, afterEach } from "vitest";
import { stripAnsi, parseW2vgrepOutput, parseRipgrepOutput, relativePath, expandTilde, SearchMatch, MatchLocation } from "../src/utils.js";

describe("stripAnsi", () => {
  describe("removes ANSI escape codes", () => {
    it("removes single color code", () => {
      const input = "\x1b[31mred text\x1b[0m";
      const result = stripAnsi(input);
      expect(result).toBe("red text");
    });

    it("removes multiple color codes", () => {
      const input = "\x1b[31mred\x1b[0m and \x1b[32mgreen\x1b[0m";
      const result = stripAnsi(input);
      expect(result).toBe("red and green");
    });

    it("removes bold and other formatting codes", () => {
      const input = "\x1b[1mbold\x1b[0m \x1b[4munderline\x1b[0m";
      const result = stripAnsi(input);
      expect(result).toBe("bold underline");
    });

    it("removes complex color codes with multiple parameters", () => {
      const input = "\x1b[38;2;255;0;0mRGB red\x1b[0m";
      const result = stripAnsi(input);
      expect(result).toBe("RGB red");
    });

    it("removes 256 color codes", () => {
      const input = "\x1b[38;5;196m256 color\x1b[0m";
      const result = stripAnsi(input);
      expect(result).toBe("256 color");
    });
  });

  describe("handles edge cases", () => {
    it("returns empty string for empty input", () => {
      expect(stripAnsi("")).toBe("");
    });

    it("returns unchanged string when no ANSI codes present", () => {
      const input = "plain text without any codes";
      expect(stripAnsi(input)).toBe(input);
    });

    it("handles string with only ANSI codes", () => {
      const input = "\x1b[31m\x1b[0m";
      expect(stripAnsi(input)).toBe("");
    });

    it("handles multiline strings with ANSI codes", () => {
      const input = "\x1b[31mline1\x1b[0m\n\x1b[32mline2\x1b[0m";
      const result = stripAnsi(input);
      expect(result).toBe("line1\nline2");
    });

    it("handles nested or adjacent ANSI codes", () => {
      const input = "\x1b[1m\x1b[31mbold red\x1b[0m\x1b[0m";
      const result = stripAnsi(input);
      expect(result).toBe("bold red");
    });
  });
});

describe("parseW2vgrepOutput", () => {
  it("keeps the complete numbered line and only splits on standalone separators", () => {
    const output = "Similarity: 0.5242\n24:   fear--\n--\nSimilarity: 1.0000\n59: key: fear  \n--\n";
    expect(parseW2vgrepOutput(output)).toEqual([
      { similarity: 0.5242, line: 24, match: "  fear--", context: ["24:   fear--"] },
      { similarity: 1, line: 59, match: "key: fear  ", context: ["59: key: fear  "] },
    ]);
  });

  it("strips highlighting", () => {
    const output = "\x1b[33mSimilarity: 0.8000\x1b[0m\n10: \x1b[31mhighlighted\x1b[0m word";
    expect(parseW2vgrepOutput(output)[0].match).toBe("highlighted word");
  });

  it("ignores invalid or empty blocks", () => {
    expect(parseW2vgrepOutput("")).toEqual([]);
    expect(parseW2vgrepOutput("Not a valid header\n1: some line")).toEqual([]);
  });
});

describe("parseRipgrepOutput", () => {
  it("drops a file whose read broke off instead of giving its lines to the next file", () => {
    const event = (type: string, file: string, line?: number, text?: string) =>
      JSON.stringify({ type, data: { path: { text: file }, line_number: line, lines: { text } } });
    // ripgrep writes no "end" for the first file and goes on with the second.
    const output = [
      event("begin", "/search/a.md"),
      event("match", "/search/a.md", 2, "fear\n"),
      event("context", "/search/a.md", 9, "only in a\n"),
      event("begin", "/search/b.md"),
      event("match", "/search/b.md", 10, "fear\n"),
      event("end", "/search/b.md"),
    ].join("\n");
    expect(parseRipgrepOutput(output, "/search", 1, "fear")).toEqual([
      { file: "b.md", line: 10, context: "fear" },
    ]);
  });
});

describe("relativePath", () => {
  describe("converts absolute to relative path", () => {
    it("removes base path prefix without trailing slash", () => {
      const result = relativePath("/a/b/c/file.txt", "/a/b");
      expect(result).toBe("c/file.txt");
    });

    it("removes base path prefix with trailing slash", () => {
      const result = relativePath("/a/b/c/file.txt", "/a/b/");
      expect(result).toBe("c/file.txt");
    });

    it("handles deeply nested paths", () => {
      const result = relativePath("/home/user/projects/app/src/utils/helper.ts", "/home/user/projects/app");
      expect(result).toBe("src/utils/helper.ts");
    });

    it("handles single level difference", () => {
      const result = relativePath("/base/file.txt", "/base");
      expect(result).toBe("file.txt");
    });
  });

  describe("handles edge cases", () => {
    it("returns original path if it does not start with base", () => {
      const result = relativePath("/different/path/file.txt", "/a/b");
      expect(result).toBe("/different/path/file.txt");
    });

    it("returns original path if base is longer than path", () => {
      const result = relativePath("/a/b", "/a/b/c/d");
      expect(result).toBe("/a/b");
    });

    it("handles partial prefix match correctly", () => {
      const result = relativePath("/a/bc/file.txt", "/a/b");
      expect(result).toBe("/a/bc/file.txt");
    });

    it("handles identical paths with trailing slash", () => {
      const result = relativePath("/a/b/", "/a/b");
      expect(result).toBe("");
    });

    it("handles identical paths without trailing slash", () => {
      const result = relativePath("/a/b", "/a/b");
      expect(result).toBe("");
    });

    it("handles empty base path", () => {
      const result = relativePath("/some/path/file.txt", "");
      expect(result).toBe("some/path/file.txt");
    });

    it("handles root base path", () => {
      const result = relativePath("/a/b/file.txt", "/");
      expect(result).toBe("a/b/file.txt");
    });
  });

  describe("real-world scenarios", () => {
    it("handles typical project structure", () => {
      const basePath = "/Users/dev/projects/my-app";

      expect(relativePath("/Users/dev/projects/my-app/src/index.ts", basePath))
        .toBe("src/index.ts");

      expect(relativePath("/Users/dev/projects/my-app/tests/unit/test.ts", basePath))
        .toBe("tests/unit/test.ts");

      expect(relativePath("/Users/dev/projects/my-app/package.json", basePath))
        .toBe("package.json");
    });

    it("handles paths with special characters", () => {
      const result = relativePath(
        "/path/to/my project/src/file-name_v2.ts",
        "/path/to/my project"
      );
      expect(result).toBe("src/file-name_v2.ts");
    });

    it("handles paths with dots", () => {
      const result = relativePath("/a/b/.hidden/file.txt", "/a/b");
      expect(result).toBe(".hidden/file.txt");
    });
  });
});

describe("expandTilde", () => {
  const originalHome = process.env.HOME;

  afterEach(() => {
    process.env.HOME = originalHome;
  });

  it("expands ~/path to home directory", () => {
    process.env.HOME = "/home/user";
    expect(expandTilde("~/documents/file.txt")).toBe("/home/user/documents/file.txt");
  });

  it("expands ~ alone to home directory", () => {
    process.env.HOME = "/home/user";
    expect(expandTilde("~")).toBe("/home/user");
  });

  it("returns path unchanged if no tilde", () => {
    expect(expandTilde("/absolute/path/file.txt")).toBe("/absolute/path/file.txt");
  });

  it("returns path unchanged if tilde not at start", () => {
    expect(expandTilde("/path/to/~file.txt")).toBe("/path/to/~file.txt");
  });

  it("handles empty HOME env", () => {
    process.env.HOME = "";
    expect(expandTilde("~/test")).toBe("/test");
  });
});

describe("SearchMatch interface", () => {
  it("creates valid SearchMatch objects", () => {
    const match: SearchMatch = {
      similarity: 0.85,
      line: 42,
      match: "matched content",
      context: ["41: before", "42: matched content", "43: after"],
    };

    expect(match.similarity).toBe(0.85);
    expect(match.line).toBe(42);
    expect(match.match).toBe("matched content");
    expect(match.context).toHaveLength(3);
  });

  it("creates SearchMatch with locations", () => {
    const match: SearchMatch = {
      similarity: 0.85,
      line: 42,
      match: "matched content",
      context: ["41: before", "42: matched content", "43: after"],
      locations: [
        { file: "src/file1.ts", line: 42, context: "before\nmatched content\nafter" },
        { file: "src/file2.ts", line: 15, context: "other before\nmatched content\nother after" },
      ],
    };

    expect(match.locations).toHaveLength(2);
    expect(match.locations![0].file).toBe("src/file1.ts");
    expect(match.locations![0].context).toContain("matched content");
    expect(match.locations![1].line).toBe(15);
  });
});

describe("MatchLocation interface", () => {
  it("creates valid MatchLocation objects", () => {
    const location: MatchLocation = {
      file: "src/utils.ts",
      line: 123,
      context: "line before\nmatched line\nline after",
    };

    expect(location.file).toBe("src/utils.ts");
    expect(location.line).toBe(123);
    expect(location.context).toContain("matched line");
  });
});
