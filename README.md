# mcp-w2vgrep

MCP server for semantic search using [w2vgrep](https://github.com/arunsupe/semantic-grep) and Word2Vec embeddings.

Unlike regular grep, finds **semantically similar** words. With the English model and the default threshold, searching for "fear" also finds "dread"; at 0.5 it finds "anxiety" and "panic" too.

## Docker (Recommended)

### Build

```bash
docker compose build
```

### Configuration

Add to your project's `.mcp.json`:

```json
{
  "mcpServers": {
    "w2vgrep": {
      "command": "docker",
      "args": [
        "run",
        "--rm",
        "-i",
        "-v", "/path/to/.config/semantic-grep:/app/models:ro",
        "-v", "/path/to/search/directory:/search:ro",
        "-e", "DOWNLOAD_MODELS=none",
        "mcp-w2vgrep-mcp-w2vgrep:latest"
      ]
    }
  }
}
```

Replace:
- `/path/to/.config/semantic-grep` — directory with Word2Vec models
- `/path/to/search/directory` — directory to search in

### First Run (Download Models)

If you don't have models, let the image download and convert them once. Each model is a ~1.3GB download and takes ~2.4GB after conversion; leave about 4GB free.

```bash
mkdir -p ~/.config/semantic-grep

# DOWNLOAD_MODELS: english, russian or english,russian
docker run --rm \
  -v "$HOME/.config/semantic-grep:/app/models" \
  -e DOWNLOAD_MODELS=english \
  mcp-w2vgrep-mcp-w2vgrep:latest true
```

`true` replaces the server command, so the container exits when the model is ready.

The container retries interrupted downloads up to three times, waiting two seconds between attempts. Restart with the same model directory to resume a partial download. If the server ignores range requests, the download restarts from the beginning. A failed decompression or conversion removes the archive so the next run can download it again.

## Native Installation

### Requirements

- [w2vgrep](https://github.com/arunsupe/semantic-grep) binary
- [ripgrep](https://github.com/BurntSushi/ripgrep) (`rg`)
- Word2Vec model files (`.bin`)
- Node.js 22.12+, 24 or 26+

### Getting Word2Vec Models

```bash
git clone https://github.com/arunsupe/semantic-grep.git
mkdir -p ~/.config/semantic-grep

# English; for Russian use cc.ru.300.vec.gz and russian.bin
curl -fL https://dl.fbaipublicfiles.com/fasttext/vectors-crawl/cc.en.300.vec.gz -o cc.en.300.vec.gz &&
  gzip -dc cc.en.300.vec.gz |
  go run semantic-grep/model_processing_utils/fasttext-to-bin.go -input - -output ~/.config/semantic-grep/english.bin
```

Use the `.vec.gz` files: w2vgrep cannot read fastText's own `.bin` format. The converter needs Go.

### Installation

```bash
git clone <repo-url> mcp-w2vgrep
cd mcp-w2vgrep
npm install
npm run build
```

### Configuration

Add to your project's `.mcp.json`:

```json
{
  "mcpServers": {
    "w2vgrep": {
      "command": "node",
      "args": ["/path/to/mcp-w2vgrep/dist/index.js"],
      "env": {
        "W2VGREP_PATH": "/path/to/w2vgrep"
      }
    }
  }
}
```

## Tool: `semantic_search`

Semantic search in text files using Word2Vec embeddings.

### Parameters

| Parameter | Type | Required | Description |
|-----------|------|----------|-------------|
| `query` | string | yes | Search query (single word recommended, phrases may crash) |
| `model_path` | string | yes | Path to Word2Vec model (.bin) |
| `threshold` | number | no | Similarity threshold (default: 0.7) |
| `path` | string | no | Directory to search (default: `/search`). For native use, supply your directory. |
| `glob` | string | no | File pattern (default: `*.md`) |
| `context` | integer | no | Lines of context (default: 2, set to 0 to reduce output) |
| `ignore_case` | boolean | no | Case-insensitive search |

In Docker, use the path inside the container. The example mounts your directory at `/search`.

### Threshold Guide

| Value | Result |
|-------|--------|
| 0.7 | Strict — only very close matches (default) |
| 0.5-0.6 | Balanced — good for most use cases |
| 0.4 | Broad — more results, some noise |
| < 0.5 | **WARNING: Can return MASSIVE amounts of data (millions of characters)!** |

## Usage Examples

### Basic search (Russian)

```json
{
  "query": "тревога",
  "model_path": "~/.config/semantic-grep/russian.bin"
}
```

### Search with lower threshold

```json
{
  "query": "happiness",
  "model_path": "~/.config/semantic-grep/english.bin",
  "threshold": 0.5
}
```

### Reduce output size

```json
{
  "query": "error",
  "model_path": "~/.config/semantic-grep/english.bin",
  "threshold": 0.6,
  "context": 0
}
```

## Response Format

```json
{
  "query": "fear",
  "total": 2,
  "matches": [
    {
      "similarity": 1.0,
      "line": 42,
      "match": "The fear of failure...",
      "context": ["42: The fear of failure..."],
      "locations": [
        {
          "file": "notes/psychology.md",
          "line": 42,
          "context": "Context before\nThe fear of failure...\nContext after"
        }
      ]
    },
    {
      "similarity": 0.72,
      "line": 15,
      "match": "Anxiety about the future",
      "context": ["15: Anxiety about the future"],
      "locations": [
        {
          "file": "diary/2024-01.md",
          "line": 15,
          "context": "..."
        }
      ]
    }
  ]
}
```

Each distinct `match` text appears once. `total` counts these items. The first occurrence supplies the match line number across the scanned files. Each location gives the line number in its file and the surrounding text requested by `context`.

The search skips lines with 65,536 bytes or more before the newline or end of file. A carriage return counts as one byte. When the search skips any lines, `skipped_lines` counts them and `skipped` lists their relative `file` and `line`. In a match's `context`, a skipped line appears as `[N bytes omitted]`.

When `read_errors` is present, the search results are incomplete. It lists the first messages about files or directories the search could not read, up to 4096 characters in total. If nothing matched, these messages are returned as an error instead.

If ripgrep cannot read some files, `locations` and `skipped` can still include results from readable files. An interrupted lookup returns an empty list.

Matches sorted by similarity (highest first). `similarity: 1.0` = exact match.

## Development

```bash
npm test           # Run tests
npm run test:watch # Watch mode
npm run build      # Build TypeScript
```

## License

MIT
