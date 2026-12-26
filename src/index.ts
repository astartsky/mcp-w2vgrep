#!/usr/bin/env node

import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import {
  CallToolRequestSchema,
  ListToolsRequestSchema,
} from "@modelcontextprotocol/sdk/types.js";
import { search } from "./search.js";

const server = new Server(
  { name: "w2vgrep", version: "1.0.0" },
  { capabilities: { tools: {} } }
);

server.setRequestHandler(ListToolsRequestSchema, async () => ({
  tools: [
    {
      name: "semantic_search",
      description: `Semantic search in text files using Word2Vec embeddings.
Unlike grep, finds semantically similar words (e.g., searching "fear" also finds "dread").

Searches recursively for *.md files in the selected directory (default /search).

Use cases:
- Find all mentions of a concept across files
- Search for synonyms and related terms
- Explore themes in documents

Response format:
{
  "query": "search term",
  "total": 1,
  "matches": [{
    "similarity": 0.85,
    "match": "matched text",
    "locations": [{
      "file": "path/to/file.md",
      "line": 42,
      "context": "surrounding text"
    }]
  }]
}

Matches are sorted by similarity (1.0 = exact match). Each distinct match text appears once. total counts these items.
Lines of 65536 bytes or more before LF or EOF (including CR) are not searched. If any occur, skipped_lines counts them and skipped lists their file and line.
When read_errors is present, the search results are incomplete. It lists the first messages about files or directories the search could not read, up to 4096 characters in total. If nothing matched, these messages are returned as an error instead.
If ripgrep cannot read some files, locations and skipped can still include results from readable files. An interrupted lookup returns an empty list.`,
      inputSchema: {
        type: "object",
        properties: {
          query: { type: "string", description: "Search query (single word recommended, phrases may crash)" },
          path: { type: "string", default: "/search", description: "Directory to search (mounted at /search in Docker)" },
          model_path: {
            type: "string",
            description:
              "Path to Word2Vec model. Russian: ~/.config/semantic-grep/russian.bin, English: ~/.config/semantic-grep/english.bin",
          },
          threshold: {
            type: "number",
            description: "Similarity threshold. 0.7=strict (default), 0.5-0.6=balanced. WARNING: values below 0.5 can return MASSIVE amounts of data (millions of characters), use with caution!",
          },
          glob: { type: "string", description: "File pattern (default: *.md)" },
          context: { type: "integer", description: "Lines of context around match (default: 2). Set to 0 to reduce output size." },
          ignore_case: { type: "boolean", description: "Ignore case" },
        },
        required: ["query", "model_path"],
      },
    },
  ],
}));

server.setRequestHandler(CallToolRequestSchema, search);

async function main() {
  const transport = new StdioServerTransport();
  await server.connect(transport);
}

main().catch(console.error);
