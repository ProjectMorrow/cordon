#!/bin/sh
# Build cordon and put a small starter script on your PATH.
# Usage: sh scripts/install.sh   (run from the project folder)
set -e
cd "$(dirname "$0")/.."
npm install
npm run build
BIN="${HOME}/.local/bin"
mkdir -p "$BIN"
cat > "$BIN/cordon" <<WRAPPER
#!/bin/sh
exec node "$(pwd)/dist/cli.js" "\$@"
WRAPPER
chmod +x "$BIN/cordon"
case ":$PATH:" in
  *":$BIN:"*) ;;
  *) echo "Add $BIN to your PATH to run cordon from any folder." ;;
esac
echo "Installed. Try: cordon doctor"
