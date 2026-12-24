#!/bin/zsh
# Builds the watch app. Usage: ./build.sh [test|store]
#   (nothing)  bin/bragster.prg, to copy to the watch
#   test       runs the unit tests in the simulator
#   store      bin/bragster.iq, to upload to the Connect IQ store
set -e
cd "$(dirname "$0")"

GARMIN="$HOME/Library/Application Support/Garmin/ConnectIQ"
if [[ ! -f "$GARMIN/current-sdk.cfg" ]]; then
  echo "Install the Connect IQ SDK first, see README.md" >&2
  exit 1
fi
SDK="$(cat "$GARMIN/current-sdk.cfg")"
KEY=developer_key.der

# Every build is signed. Updates in the store need the same key each time.
if [[ ! -f $KEY ]]; then
  openssl genrsa 4096 2>/dev/null |
    openssl pkcs8 -topk8 -outform DER -out $KEY -nocrypt
  chmod 600 $KEY
  echo "Made $KEY. Keep a copy of it if you publish the app."
fi

mkdir -p bin
case "$1" in
  test)
    "$SDK/bin/monkeyc" -d fr265 -f monkey.jungle -o bin/test.prg -y $KEY -w -t
    open -g -a "$SDK/bin/ConnectIQ.app"
    sleep 8
    "$SDK/bin/monkeydo" bin/test.prg fr265 -t
    ;;
  store)
    "$SDK/bin/monkeyc" -e -r -f monkey.jungle -o bin/bragster.iq -y $KEY -w
    ;;
  *)
    "$SDK/bin/monkeyc" -d fr265 -r -f monkey.jungle -o bin/bragster.prg -y $KEY -w
    echo "Built garmin/bin/bragster.prg"
    ;;
esac
