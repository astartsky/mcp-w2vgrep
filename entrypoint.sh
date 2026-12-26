#!/bin/sh
# stdout belongs to the MCP protocol, so every message here goes to stderr.
set -e
set -o pipefail

MODEL_DIR="${MODEL_DIR:-/app/models}"
DOWNLOAD_MODELS="${DOWNLOAD_MODELS:-english}"

# Skip download if explicitly set to "none" or "skip"
if [ "$DOWNLOAD_MODELS" = "none" ] || [ "$DOWNLOAD_MODELS" = "skip" ]; then
    echo "Skipping model download (DOWNLOAD_MODELS=$DOWNLOAD_MODELS)" >&2
    echo "Starting MCP server..." >&2
    exec "$@"
fi

download_model() {
    local lang="$1"
    local url=""
    local filename=""

    # w2vgrep cannot read fastText .bin files, so take the text vectors
    # and convert them to its Word2Vec binary format.
    case "$lang" in
        english)
            url="https://dl.fbaipublicfiles.com/fasttext/vectors-crawl/cc.en.300.vec.gz"
            filename="english.bin"
            ;;
        russian)
            url="https://dl.fbaipublicfiles.com/fasttext/vectors-crawl/cc.ru.300.vec.gz"
            filename="russian.bin"
            ;;
        *)
            echo "Unknown model: $lang" >&2
            return 1
            ;;
    esac

    local filepath="$MODEL_DIR/$filename"

    if [ -f "$filepath" ]; then
        echo "Model $filename already exists, skipping download" >&2
        return 0
    fi

    echo "Downloading $lang model (~1.3GB compressed, ~2.4GB converted)..." >&2
    echo "This may take a while on first run..." >&2

    # The final name appears only after a complete download and conversion.
    curl -fL --progress-bar "$url" -o "$filepath.vec.gz.part"
    gzip -dc "$filepath.vec.gz.part" | fasttext-to-bin -input - -output "$filepath.part" >&2
    mv "$filepath.part" "$filepath"
    rm "$filepath.vec.gz.part"

    echo "Model $filename is ready" >&2
}

# Create model directory if it doesn't exist
mkdir -p "$MODEL_DIR"

# Parse DOWNLOAD_MODELS (comma-separated list) - POSIX compatible
OLD_IFS="$IFS"
IFS=','
for model in $DOWNLOAD_MODELS; do
    # Trim whitespace
    model=$(echo "$model" | tr -d ' ')
    if [ -n "$model" ]; then
        download_model "$model"
    fi
done
IFS="$OLD_IFS"

echo "Starting MCP server..." >&2
exec "$@"
