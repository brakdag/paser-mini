#!/bin/bash
set -e

echo "Starting BunPani (Paser Mini compiled native binary with Bun) installation..."

# 1. Verify we are in the project root
if [ ! -f "package.json" ]; then
    echo "Error: You must run this script from the project root (where package.json is located)."
    exit 1
fi

# 2. Verify bun dependency and PATH
if ! command -v bun &> /dev/null; then
    if [ -f "$HOME/.bun/bin/bun" ]; then
        export PATH="$HOME/.bun/bin:$PATH"
    else
        echo "Error: bun is not installed or not found in PATH."
        echo "Please install Bun first or ensure $HOME/.bun/bin is in your PATH."
        exit 1
    fi
fi

PROJECT_ROOT=$(pwd)
echo "Project at: $PROJECT_ROOT"

# 3. Install dependencies using Bun
echo "Installing dependencies with Bun..."
bun install

# 4. Compile to a native standalone binary using bun build --compile --trim
echo "Compiling native standalone binary 'bunpani' with --trim..."
mkdir -p "$PROJECT_ROOT/bin"

bun build src/main.js --compile --trim --outfile "$PROJECT_ROOT/bin/bunpani"

chmod +x "$PROJECT_ROOT/bin/bunpani"

# 5. Configure symbolic link (exposed globally as bunpani)
echo "Configuring global 'bunpani' command..."
mkdir -p "$HOME/.local/bin"

ln -sf "$PROJECT_ROOT/bin/bunpani" "$HOME/.local/bin/bunpani"

echo ""
echo "✓ BunPani native compilation & installation successful!"
echo "Make sure '$HOME/.local/bin' is in your PATH."
echo "Try running: bunpani --help"
