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

download_archive() {
    local url="$1" archive="$2" attempt=1 status code
    # A fresh curl process resumes from the current size. curl --retry
    # can rewind the output to the size at the start of the transfer.
    # The speed limit turns a stalled transfer into a retry.
    while :; do
        if status=$(curl -fL --progress-bar --connect-timeout 30 --speed-limit 1024 --speed-time 60 -C - -w '%{http_code}' "$url" -o "$archive"); then
            return 0
        else
            code=$?
        fi
        case "$code:$status" in
            22:416) return 0 ;; # A complete archive still needs validation.
            33:*) rm -f "$archive" ;; # Server ignored Range.
            5:*|6:*|7:*|18:*|28:*|35:*|52:*|55:*|56:*|92:*|22:408|22:429|22:5??) ;;
            *) return "$code" ;;
        esac
        if [ "$attempt" -ge 4 ]; then return "$code"; fi
        attempt=$((attempt + 1))
        echo "Download interrupted (curl $code), retrying ($attempt/4)..." >&2
        sleep 2
    done
}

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
    download_archive "$url" "$filepath.vec.gz.part"
    gzip -dc "$filepath.vec.gz.part" | fasttext-to-bin -input - -output "$filepath.part" >&2 || {
        local code=$?
        rm -f "$filepath.vec.gz.part" "$filepath.part"
        return "$code"
    }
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
