#!/usr/bin/env bash
# ==============================================================================
# ChurchFlow - Interactive iPhone Sideloading Installer
# ==============================================================================
# Works with any connected iPhone (iOS 14.0 - iOS 18.x).
# Sideloads ChurchFlow.ipa directly over USB using AltServer & local Anisette.
# ==============================================================================

set -euo pipefail
export TZ=UTC

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PROJECT_ROOT="$SCRIPT_DIR"
IPA_PATH="$PROJECT_ROOT/releases/ChurchFlow.ipa"

CYAN='\033[0;36m'
GREEN='\033[0;32m'
YELLOW='\033[1;33m'
RED='\033[0;31m'
BOLD='\033[1m'
NC='\033[0m' # No Color

# ------------------------------------------------------------------------------
# Locate System / Bundled Tools
# ------------------------------------------------------------------------------
# 1. Check AltServer
ALTSERVER=""
if [ -f "$PROJECT_ROOT/tools/ios/bin/AltServer" ]; then
  ALTSERVER="$PROJECT_ROOT/tools/ios/bin/AltServer"
elif [ -f "/home/isaac/.local/ios-tools/bin/AltServer" ]; then
  ALTSERVER="/home/isaac/.local/ios-tools/bin/AltServer"
elif command -v AltServer >/dev/null 2>&1; then
  ALTSERVER="$(command -v AltServer)"
fi

# 2. Check libimobiledevice tools
if [ -d "/home/isaac/.local/ios-tools/root" ]; then
  export PATH="/home/isaac/.local/ios-tools/root/usr/bin:$PROJECT_ROOT/tools/ios/bin:$PATH"
  export LD_LIBRARY_PATH="/home/isaac/.local/ios-tools/root/usr/lib/x86_64-linux-gnu:${LD_LIBRARY_PATH:-}"
fi

if [ -z "$ALTSERVER" ] || [ ! -x "$ALTSERVER" ]; then
  echo -e "${RED}[ERROR] AltServer binary not found.${NC}"
  echo "Please run the server setup script first:"
  echo -e "   ${CYAN}bash scripts/setup-ios-server.sh${NC}"
  exit 1
fi

# ------------------------------------------------------------------------------
# CLI Flags & Arguments
# ------------------------------------------------------------------------------
TARGET_UDID=""
APPLE_ID=""
APPLE_PASSWORD=""
CHECK_ONLY=false

usage() {
  echo "Usage: ./install-iphone.sh [OPTIONS] [APPLE_ID] [PASSWORD]"
  echo ""
  echo "Options:"
  echo "  -u, --udid <UDID>      Specify target iPhone UDID (optional if single phone plugged in)"
  echo "  -a, --apple-id <ID>    Specify Apple ID (e.g. jmryouthsonfire@gmail.com)"
  echo "  -p, --password <PASS>  Specify Apple ID password"
  echo "  -c, --check            Check connected devices and server health only, do not install"
  echo "  -h, --help             Show this help message"
  echo ""
  echo "Examples:"
  echo "  ./install-iphone.sh"
  echo "  ./install-iphone.sh jmryouthsonfire@gmail.com"
  echo "  ./install-iphone.sh --check"
  exit 0
}

while [[ $# -gt 0 ]]; do
  case "$1" in
    -u|--udid)
      TARGET_UDID="$2"
      shift 2
      ;;
    -a|--apple-id)
      APPLE_ID="$2"
      shift 2
      ;;
    -p|--password)
      APPLE_PASSWORD="$2"
      shift 2
      ;;
    -c|--check)
      CHECK_ONLY=true
      shift
      ;;
    -h|--help)
      usage
      ;;
    *)
      if [ -z "$APPLE_ID" ]; then
        APPLE_ID="$1"
      elif [ -z "$APPLE_PASSWORD" ]; then
        APPLE_PASSWORD="$1"
      fi
      shift
      ;;
  esac
done

echo -e "${CYAN}==========================================================${NC}"
echo -e "${CYAN}        ChurchFlow - iOS Sideloading Installer           ${NC}"
echo -e "${CYAN}==========================================================${NC}"

# ------------------------------------------------------------------------------
# Anisette v3 Service Verification
# ------------------------------------------------------------------------------
export ALTSERVER_ANISETTE_SERVER="${ALTSERVER_ANISETTE_SERVER:-http://127.0.0.1:6969}"

if ! curl -sf "$ALTSERVER_ANISETTE_SERVER" >/dev/null 2>&1; then
  echo -e "${YELLOW}Starting local Anisette v3 Docker service...${NC}"
  if docker info >/dev/null 2>&1; then
    docker start local-anisette >/dev/null 2>&1 || \
      docker run -d --restart unless-stopped --name local-anisette -p 127.0.0.1:6969:6969 dadoum/anisette-v3-server:latest >/dev/null
    sleep 2
    # Ensure modern clientInfo is configured to prevent Apple HTTP 429 edge blocks
    docker exec local-anisette sh -c '
    if [ -f /home/Alcoholic/.config/anisette-v3/device.json ]; then
      sed -i "s|<MacBookPro13,2> <macOS;13.1;22C65>|<MacBookPro18,1> <macOS;14.5;23F79>|g" /home/Alcoholic/.config/anisette-v3/device.json 2>/dev/null || true
    fi
    ' >/dev/null 2>&1 || true
  else
    echo -e "${RED}[ERROR] Docker is not running. Please start Docker or run scripts/setup-ios-server.sh.${NC}"
    exit 1
  fi
fi

if ! curl -sf "$ALTSERVER_ANISETTE_SERVER" >/dev/null 2>&1; then
  echo -e "${RED}[ERROR] Anisette service at $ALTSERVER_ANISETTE_SERVER is not responding.${NC}"
  exit 1
fi
echo -e "${GREEN}✓ Apple Authentication Helper (Anisette v3) is active.${NC}"

# ------------------------------------------------------------------------------
# Check IPA Build
# ------------------------------------------------------------------------------
if [ ! -f "$IPA_PATH" ]; then
  echo -e "\n${YELLOW}ChurchFlow.ipa not found at: $IPA_PATH${NC}"
  echo "Building ChurchFlow.ipa from source..."
  "$PROJECT_ROOT/mobile/ios-native/build-ipa.sh"
fi

if [ ! -f "$IPA_PATH" ]; then
  echo -e "${RED}[ERROR] Failed to find or build ChurchFlow.ipa${NC}"
  exit 1
fi
IPA_SIZE=$(du -h "$IPA_PATH" | cut -f1)
echo -e "${GREEN}✓ Application ready: ChurchFlow.ipa ($IPA_SIZE)${NC}"

# ------------------------------------------------------------------------------
# Detect Connected iPhones
# ------------------------------------------------------------------------------
# Ensure usbmuxd daemon is running
if command -v systemctl >/dev/null 2>&1; then
  if ! systemctl is-active --quiet usbmuxd 2>/dev/null; then
    sudo systemctl start usbmuxd 2>/dev/null || true
  fi
fi

echo -e "\n${YELLOW}Detecting connected iPhones via USB...${NC}"

get_connected_devices() {
  idevice_id -l 2>/dev/null | grep -E '^[0-9a-fA-F-]{25,40}$' || true
}

DEVICE_LIST=($(get_connected_devices))

if [ ${#DEVICE_LIST[@]} -eq 0 ]; then
  echo -e "${YELLOW}No iPhone detected over USB.${NC}"
  echo "-> Please plug in the iPhone via USB cable."
  echo "-> Make sure the iPhone screen is ${BOLD}UNLOCKED${NC}."
  
  # Wait loop (up to 30 seconds)
  for i in {1..15}; do
    sleep 2
    DEVICE_LIST=($(get_connected_devices))
    if [ ${#DEVICE_LIST[@]} -gt 0 ]; then
      break
    fi
  done
fi

if [ ${#DEVICE_LIST[@]} -eq 0 ]; then
  echo -e "${RED}[ERROR] Timed out waiting for an iPhone to connect.${NC}"
  echo "Troubleshooting:"
  echo "  1. Unplug and replug the USB cable."
  echo "  2. Ensure you are using a data-capable Apple Lightning / USB-C cable."
  echo "  3. Unlock the iPhone screen so usbmuxd can detect it."
  exit 1
fi

# Select target UDID
SELECTED_UDID=""
if [ -n "$TARGET_UDID" ]; then
  SELECTED_UDID="$TARGET_UDID"
elif [ ${#DEVICE_LIST[@]} -eq 1 ]; then
  SELECTED_UDID="${DEVICE_LIST[0]}"
else
  echo -e "\n${CYAN}Multiple iOS devices detected! Select target device:${NC}"
  for i in "${!DEVICE_LIST[@]}"; do
    D_UDID="${DEVICE_LIST[$i]}"
    D_NAME=$(ideviceinfo -u "$D_UDID" -k DeviceName 2>/dev/null || echo "iPhone")
    D_VER=$(ideviceinfo -u "$D_UDID" -k ProductVersion 2>/dev/null || echo "Unknown iOS")
    echo "  [$((i+1))] $D_NAME (iOS $D_VER) - UDID: $D_UDID"
  done
  read -r -p "Enter choice [1-${#DEVICE_LIST[@]}]: " CHOICE
  INDEX=$((CHOICE-1))
  if [ "$INDEX" -ge 0 ] && [ "$INDEX" -lt "${#DEVICE_LIST[@]}" ]; then
    SELECTED_UDID="${DEVICE_LIST[$INDEX]}"
  else
    echo -e "${RED}Invalid selection.${NC}"
    exit 1
  fi
fi

DEVICE_NAME=$(ideviceinfo -u "$SELECTED_UDID" -k DeviceName 2>/dev/null || echo "iPhone")
IOS_VERSION=$(ideviceinfo -u "$SELECTED_UDID" -k ProductVersion 2>/dev/null || echo "iOS")

echo -e "\n${GREEN}==========================================================${NC}"
echo -e "${GREEN} Target Device : ${BOLD}$DEVICE_NAME (iOS $IOS_VERSION)${NC}"
echo -e "${GREEN} Device UDID   : $SELECTED_UDID${NC}"
echo -e "${GREEN} App Package   : ChurchFlow ($IPA_PATH)${NC}"
echo -e "${GREEN}==========================================================${NC}"

# Check Trust / Pairing
if ! idevicepair -u "$SELECTED_UDID" validate >/dev/null 2>&1; then
  echo -e "\n${YELLOW}Device pairing required.${NC}"
  echo -e "${BOLD}-> IMPORTANT: Unlock your iPhone screen and tap 'Trust This Computer' if prompted.${NC}"
  idevicepair -u "$SELECTED_UDID" pair || {
    echo -e "${YELLOW}Pairing request sent. Please check your iPhone screen, tap Trust, enter passcode, and re-run.${NC}"
  }
fi

if $CHECK_ONLY; then
  echo -e "\n${GREEN}✓ Preflight checks passed! Server and iPhone are ready for installation.${NC}"
  exit 0
fi

# ------------------------------------------------------------------------------
# Credentials Handling
# ------------------------------------------------------------------------------
DEFAULT_APPLE_ID="jmryouthsonfire@gmail.com"

if [ -z "$APPLE_ID" ]; then
  echo ""
  read -r -p "Enter Apple ID [default: $DEFAULT_APPLE_ID]: " INPUT_ID
  APPLE_ID="${INPUT_ID:-$DEFAULT_APPLE_ID}"
fi

if [ -z "$APPLE_PASSWORD" ]; then
  read -r -s -p "Enter password for $APPLE_ID: " APPLE_PASSWORD
  echo ""
fi

# ------------------------------------------------------------------------------
# Signing & Installation
# ------------------------------------------------------------------------------
echo -e "\n${CYAN}----------------------------------------------------------${NC}"
echo -e "${CYAN}Signing ChurchFlow with Apple ID and installing to iPhone...${NC}"
echo -e "${BOLD}👉 NOTE: Apple will send a 6-digit verification code to your device.${NC}"
echo -e "${BOLD}👉 When prompted with 'Enter two factor code', type it and press Enter.${NC}"
echo -e "${CYAN}----------------------------------------------------------${NC}\n"

# Execute AltServer directly
"$ALTSERVER" -u "$SELECTED_UDID" -a "$APPLE_ID" -p "$APPLE_PASSWORD" "$IPA_PATH"

# ------------------------------------------------------------------------------
# Post-Install Verification & iOS Settings Guidance
# ------------------------------------------------------------------------------
echo -e "\n${GREEN}==========================================================${NC}"
echo -e "${GREEN}🎉 ChurchFlow has been successfully installed on $DEVICE_NAME!${NC}"
echo -e "${GREEN}==========================================================${NC}"

echo -e "\n${BOLD}FINAL STEP ON YOUR IPHONE (One-Time Setup):${NC}"
echo "Because the app was signed with your church/personal Apple ID,"
echo "iOS requires you to trust the developer profile before opening the app:"
echo ""
echo -e "  1. Open ${BOLD}Settings${NC} on your iPhone."
echo -e "  2. Go to ${BOLD}General${NC} ➔ ${BOLD}VPN & Device Management${NC} (or 'Profiles & Device Management')."
echo -e "  3. Under 'Developer App', tap ${BOLD}$APPLE_ID${NC}."
echo -e "  4. Tap ${BOLD}Trust \"$APPLE_ID\"${NC} and confirm ${BOLD}Trust${NC}."
echo -e "  5. Return to your home screen and open ${BOLD}ChurchFlow${NC}!"
echo -e "\n${CYAN}Note for Free Apple IDs: This install runs for 7 days. To refresh it weekly, simply plug in the iPhone and run this script again (takes 15 seconds).${NC}\n"
