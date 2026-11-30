#!/data/data/com.termux/files/usr/bin/bash
#######################################################################
#  KaizOS Shell-First Setup for Unrooted Android (Termux) & Linux
#
#  Turns an old Android phone/tablet (no root, no PC, no X11 bloat) or
#  POSIX Linux shell into KaizOS, giving immediate CLI access to Evelyn
#  and the Sovereign Quartet (Kaizo, CandOR, Evelyn, Phillips++) plus
#  a native Android touch on-screen keyboard Extra Keys bar.
#
#  Clean-room MIT script adapting user-space Android survival, conflict-
#  safe apt/dpkg resolution, hardware-property GPU detection, and
#  Android 10+ network guards inspired by mayukh4/linux-android (MIT).
#######################################################################

# Avoid set -e and set -u (Termux has legitimately empty vars and optional
# packages whose failures must be reported cleanly rather than killing setup).
set -o pipefail

# Dynamic path detection (supports secondary Android user profiles & Linux)
TERMUX_PREFIX="${PREFIX:-/data/data/com.termux/files/usr}"
TERMUX_HOME="${HOME:-/data/data/com.termux/files/home}"

MODE="lite"          # lite (<100 MB, Node + C89) | c-only (<10 MB, C89) | gpu (+Vulkan/Turnip)
INSTALL_LAN="no"     # openssh + background LAN Ark server
INSTALL_KB="yes"     # Termux touch Extra Keys bar above Android on-screen keyboard
ASSUME_YES="no"
LINUX_LOCAL="no"

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]:-$0}")" 2>/dev/null && pwd || pwd)"
DEFAULT_EVELYN_ROOT="$(cd "$SCRIPT_DIR/.." 2>/dev/null && pwd || echo "$TERMUX_HOME/evelyn")"
EVELYN_ROOT="${KAIZOS_EVELYN_ROOT:-$DEFAULT_EVELYN_ROOT}"
LOG_FILE="$TERMUX_HOME/kaizos-setup.log"

APT_OPTS=(
    -o Dpkg::Options::=--force-confdef
    -o Dpkg::Options::=--force-confold
    -o Acquire::Retries=3
    -o Acquire::http::Timeout=30
    -o Acquire::https::Timeout=30
    -o DPkg::Lock::Timeout=300
)

usage() {
    cat << 'USAGE'
Usage: bash kaizos/kaizos-setup.sh [options]

Turn an unrooted Android phone (Termux) or Linux shell into KaizOS with
instant CLI access to Evelyn, Kaizo, CandOR, and Phillips++, plus a
one-tap touch bar above Android's built-in on-screen keyboard (0 MB X11 bloat).

Options:
  --lite          Node.js + C89 + ROY3 CLI & native browser GUI (<100 MB, default)
  --c-only        C89 native binary only (<10 MB added, sub-10ms cold start)
  --gpu           Add Mesa/Turnip Vulkan compute stack (Snapdragon Adreno / Zink)
  --lan           Install OpenSSH (port 8022) + LAN Ark startup scripts
  --no-keyboard   Skip configuring ~/.termux/termux.properties Extra Keys bar
  --linux         Install into ~/.local/bin on standard POSIX Linux (non-Termux)
  --root <dir>    Path to Evelyn folder (default: parent of kaizos/)
  -y, --yes       Unattended mode (accept defaults)
  -h, --help      Show this help
USAGE
}

parse_args() {
    while [ $# -gt 0 ]; do
        case "$1" in
            --lite)        MODE="lite" ;;
            --c-only)      MODE="c-only" ;;
            --gpu)         MODE="gpu" ;;
            --lan)         INSTALL_LAN="yes" ;;
            --no-keyboard) INSTALL_KB="no" ;;
            --keyboard)    INSTALL_KB="yes" ;;
            --linux)       LINUX_LOCAL="yes" ;;
            --root)
                shift
                EVELYN_ROOT="${1:-$EVELYN_ROOT}"
                ;;
            -y|--yes)      ASSUME_YES="yes" ;;
            -h|--help)     usage; exit 0 ;;
            *)
                echo "Unknown option: $1" >&2
                usage >&2
                exit 2
                ;;
        esac
        shift
    done
}

# Safe interactive input even when piped via `curl ... | bash`
TTY_IN=""
if [ -t 0 ]; then
    TTY_IN=/dev/stdin
elif { : < /dev/tty; } 2>/dev/null; then
    TTY_IN=/dev/tty
fi

ask() {
    local __reply=""
    if [ "$ASSUME_YES" != "yes" ] && [ -n "$TTY_IN" ]; then
        read -rp "$2" __reply < "$TTY_IN" || __reply=""
    fi
    printf -v "$1" '%s' "$__reply"
}

RED='\033[0;31m'
GREEN='\033[0;32m'
YELLOW='\033[1;33m'
CYAN='\033[0;36m'
WHITE='\033[1;37m'
GRAY='\033[0;90m'
NC='\033[0m'

log() {
    echo "[$(date '+%Y-%m-%d %H:%M:%S')] $*" >> "$LOG_FILE"
}

last_log_line() {
    tail -n 3 "$LOG_FILE" 2>/dev/null \
        | tr -d '\r' \
        | grep -v '^[[:space:]]*$' \
        | tail -n 1
}

spinner() {
    local pid=$1
    local message=$2
    local optional=${3:-}
    local spin=('|' '/' '-' '\')
    local i=0 tick=0
    local start=$SECONDS elapsed=0
    local size=0 last_size=-1 last_change=$SECONDS warned=0 detail="" line=""

    while kill -0 "$pid" 2>/dev/null; do
        elapsed=$((SECONDS - start))
        if [ $((tick % 10)) -eq 0 ]; then
            size=$(wc -c < "$LOG_FILE" 2>/dev/null || echo 0)
            if [ "$size" != "$last_size" ]; then
                last_size=$size
                last_change=$SECONDS
            fi
            [ "$elapsed" -ge 4 ] && detail=$(last_log_line)
            if [ "$warned" -eq 0 ] && [ $((SECONDS - last_change)) -ge 300 ]; then
                warned=1
                printf "\r\033[K  ${YELLOW}!${NC}  No log movement for 5m; check network & keep Termux awake.\n"
                log "STALL: 300s during $message"
            fi
        fi
        line=$(printf "%s [%d:%02d]" "$message" $((elapsed / 60)) $((elapsed % 60)))
        [ -n "$detail" ] && line="$line - ${detail:0:42}"
        printf "\r\033[K  ${CYAN}%s${NC}  %s" "${spin[$i]}" "$line"
        i=$(( (i + 1) % 4 ))
        tick=$((tick + 1))
        sleep 0.1
    done

    wait "$pid"
    local code=$?
    if [ "$code" -eq 0 ]; then
        printf "\r\033[K  ${GREEN}OK${NC} %s\n" "$message"
        log "OK: $message"
    elif [ "$optional" = "optional" ]; then
        printf "\r\033[K  ${YELLOW}SKIP${NC} %s (optional)\n" "$message"
        log "OPTIONAL SKIP: $message"
        return 0
    else
        printf "\r\033[K  ${RED}ERR${NC} %s (see $LOG_FILE)\n" "$message"
        log "FAILED: $message"
    fi
    return "$code"
}

# ============== CONFLICT-SAFE DPKG / APT RESOLVER ==============
pkg_installed() {
    [ "$(dpkg-query -W -f='${db:Status-Status}' "$1" 2>/dev/null)" = "installed" ]
}

pkg_version() {
    dpkg-query -W -f='${Version}' "$1" 2>/dev/null
}

apt_field() {
    apt-cache show "$1" 2>/dev/null \
        | sed -n '1,/^$/p' \
        | grep -i "^$2:" \
        | head -1 \
        | sed "s/^[^:]*:[[:space:]]*//"
}

dep_names() {
    echo "$1" | tr ',' '\n' | sed 's/(.*//' | tr -d ' \t' | grep -v '^$'
}

conflict_is_real() {
    local item="$1" cname cop cver iver
    cname=$(echo "$item" | sed 's/(.*//' | tr -d ' \t')
    [ -z "$cname" ] && return 1
    pkg_installed "$cname" || return 1
    case "$item" in
        *"("*")"*) ;;
        *) return 0 ;;
    esac
    cop=$(echo "$item"  | sed -n 's/.*(\([<>=]\{1,2\}\)[[:space:]]*[^)]*).*/\1/p')
    cver=$(echo "$item" | sed -n 's/.*([<>=]\{1,2\}[[:space:]]*\([^)]*\)).*/\1/p')
    iver=$(pkg_version "$cname")
    if [ -z "$cop" ] || [ -z "$cver" ] || [ -z "$iver" ]; then
        return 0
    fi
    case "$cop" in
        "<<") cop="lt" ;;
        "<="|"<") cop="le" ;;
        "=")      cop="eq" ;;
        ">="|">") cop="ge" ;;
        ">>")     cop="gt" ;;
        *) return 0 ;;
    esac
    dpkg --compare-versions "$iver" "$cop" "$cver"
}

provider_of() {
    dpkg-query -W -f='${db:Status-Status}|${Package}|${Provides}\n' 2>/dev/null \
        | awk -F'|' -v want="$1" '
            $1 == "installed" {
                n = split($3, a, ",")
                for (i = 1; i <= n; i++) {
                    p = a[i]; sub(/\(.*/, "", p); gsub(/[ \t]/, "", p)
                    if (p == want) { print $2; exit }
                }
            }'
}

safe_install_pkg() {
    local pkg=$1
    local label=${2:-$pkg}
    local optional=${3:-}

    if pkg_installed "$pkg"; then
        printf "  ${GRAY}~${NC}  %s (already installed)\n" "$label"
        return 0
    fi

    local provider
    provider=$(provider_of "$pkg")
    if [ -n "$provider" ]; then
        printf "  ${GRAY}~${NC}  %s (provided by %s)\n" "$label" "$provider"
        return 0
    fi

    if ! apt-cache show "$pkg" >/dev/null 2>&1; then
        printf "  ${YELLOW}!${NC}  %s (unavailable in repo)\n" "$label"
        return 1
    fi

    local swappable item cname
    swappable=$(dep_names "$(apt_field "$pkg" Replaces)
$(apt_field "$pkg" Provides)")

    while IFS= read -r item; do
        [ -z "$(echo "$item" | tr -d ' \t')" ] && continue
        if conflict_is_real "$item"; then
            cname=$(echo "$item" | sed 's/(.*//' | tr -d ' \t')
            if ! echo "$swappable" | grep -qx "$cname"; then
                printf "  ${YELLOW}!${NC}  %s (skipped - conflicts with %s)\n" "$label" "$cname"
                log "SKIP conflict: $pkg vs $cname"
                return 1
            fi
        fi
    done <<< "$(apt_field "$pkg" Conflicts | tr ',' '\n')"

    (DEBIAN_FRONTEND=noninteractive apt-get install -y "${APT_OPTS[@]}" "$pkg" < /dev/null >> "$LOG_FILE" 2>&1) &
    spinner $! "Installing ${label}..." "$optional"
}

# ============== HARDWARE & GPU PROBE ==============
GPU_DRIVER="zink_native"
detect_hardware() {
    if [ "$LINUX_LOCAL" = "yes" ]; then
        echo -e "  ${CYAN}Target :${NC} ${WHITE}Standard POSIX Linux (~/.local)${NC}"
        return 0
    fi
    local brand model rel abi egl hw
    model=$(getprop ro.product.model 2>/dev/null); model=${model:-Unknown}
    brand=$(getprop ro.product.brand 2>/dev/null); brand=${brand:-Android}
    rel=$(getprop ro.build.version.release 2>/dev/null); rel=${rel:-Unknown}
    abi=$(getprop ro.product.cpu.abi 2>/dev/null); abi=${abi:-arm64-v8a}
    egl=$(getprop ro.hardware.egl 2>/dev/null || echo "")
    hw=$(getprop ro.hardware 2>/dev/null || echo "")

    echo -e "  ${CYAN}Device :${NC} ${WHITE}${brand} ${model} (Android ${rel}, ${abi})${NC}"
    if [[ "$egl" == *"adreno"* ]] || [[ "$egl" == *"Adreno"* ]] || \
       [[ "$hw" == *"adreno"* ]]  || [[ "$hw" == *"msm"* ]]     || [[ "$hw" == *"qcom"* ]]; then
        GPU_DRIVER="freedreno"
        echo -e "  ${CYAN}GPU    :${NC} ${GREEN}Qualcomm Adreno (Turnip Vulkan ready)${NC}"
    else
        GPU_DRIVER="zink_native"
        echo -e "  ${CYAN}GPU    :${NC} ${WHITE}Non-Adreno / Zink fallback${NC}"
    fi

    # Android 12+ Phantom Process Killer check
    case "$rel" in
        12*|13*)
            echo -e "  ${GRAY}Tip (Android 12-13): disable phantom process killer if background daemons stop.${NC}"
            ;;
        14*|15*|16*)
            echo -e "  ${GRAY}Tip (Android 14+): Developer options -> Disable child process restrictions.${NC}"
            ;;
    esac
}

# ============== TERMUX PACKAGES ==============
install_termux_packages() {
    [ "$LINUX_LOCAL" = "yes" ] && return 0

    echo -e "\n${CYAN}[1/4] Updating Termux base packages...${NC}"
    (DEBIAN_FRONTEND=noninteractive apt-get update -y "${APT_OPTS[@]}" < /dev/null >> "$LOG_FILE" 2>&1) &
    spinner $! "Refreshing package index..."

    # Foreground upgrade prevents silent death on first-run libpcre / libandroid-selinux swap
    if ! DEBIAN_FRONTEND=noninteractive pkg upgrade -y "${APT_OPTS[@]}" < /dev/null >> "$LOG_FILE" 2>&1; then
        echo -e "\n  ${YELLOW}! Library upgrade conflict (common on fresh Termux).${NC}"
        echo -e "    1. Force-close Termux completely"
        echo -e "    2. Reopen Termux, run: ${GREEN}pkg upgrade -y${NC}"
        echo -e "    3. Re-run this script (completed steps are skipped)"
        exit 1
    fi

    echo -e "\n${CYAN}[2/4] Installing KaizOS runtime (${MODE} mode, 0 MB X11 bloat)...${NC}"
    safe_install_pkg "clang" "Clang C89 Compiler (for native evelyn binary)" "optional"
    safe_install_pkg "make"  "GNU Make" "optional"
    safe_install_pkg "termux-api" "Termux API (wake-lock & browser bridge)" "optional"

    if [ "$MODE" != "c-only" ]; then
        safe_install_pkg "nodejs-lts" "Node.js LTS (Evelyn ROY3 + Quartet CLI + GUI)"
    fi

    if [ "$INSTALL_LAN" = "yes" ]; then
        safe_install_pkg "openssh" "OpenSSH (port 8022 LAN terminal)" "optional"
    fi

    if [ "$MODE" = "gpu" ]; then
        safe_install_pkg "x11-repo" "X11 Repo (Mesa/Vulkan packages)" "optional"
        (DEBIAN_FRONTEND=noninteractive apt-get update -y "${APT_OPTS[@]}" < /dev/null >> "$LOG_FILE" 2>&1) &
        spinner $! "Refreshing repo index for Vulkan..." "optional"
        if pkg_installed "mesa-zink"; then
            safe_install_pkg "vulkan-loader-generic" "Vulkan Loader" "optional"
            if [ "$GPU_DRIVER" = "freedreno" ]; then
                safe_install_pkg "mesa-zink-vulkan-icd-freedreno" "Turnip Vulkan ICD" "optional"
            else
                safe_install_pkg "mesa-zink-vulkan-icd-swrast" "SwRast Vulkan ICD" "optional"
            fi
        else
            safe_install_pkg "mesa" "Mesa (Zink)" "optional"
            safe_install_pkg "vulkan-loader-generic" "Vulkan Loader" "optional"
            if [ "$GPU_DRIVER" = "freedreno" ]; then
                safe_install_pkg "mesa-vulkan-icd-freedreno" "Turnip Vulkan ICD" "optional"
            else
                safe_install_pkg "mesa-vulkan-icd-swrast" "SwRast Vulkan ICD" "optional"
            fi
        fi
    fi
}

# ============== BUILD C89 BINARY & INSTALL SHIMS ==============
install_kaizos_shims() {
    echo -e "\n${CYAN}[3/4] Wiring instant Evelyn & Sovereign Quartet CLI commands...${NC}"

    local BIN_DIR="$TERMUX_PREFIX/bin"
    local SHEBANG="$TERMUX_PREFIX/bin/sh"
    if [ "$LINUX_LOCAL" = "yes" ]; then
        BIN_DIR="$HOME/.local/bin"
        SHEBANG="/bin/sh"
    fi
    mkdir -p "$BIN_DIR" "$HOME/.config" "$HOME/.kaizos/evelyn_data"

    # Compile ultra-fast C89 edition when compiler + c/Makefile are present
    if [ -f "$EVELYN_ROOT/c/Makefile" ] && command -v cc >/dev/null 2>&1; then
        (make -C "$EVELYN_ROOT/c" >> "$LOG_FILE" 2>&1) &
        spinner $! "Compiling native C89 evelyn binary..." "optional"
    fi

    # Write Quartet shims: evelyn, kaizo, candor (CandOR), phillips (Phillips++)
    local cmd
    for cmd in evelyn kaizo candor phillips; do
        cat > "$BIN_DIR/$cmd" << SHIMEOF
#!${SHEBANG}
EVELYN_ROOT="\${KAIZOS_EVELYN_ROOT:-${EVELYN_ROOT}}"
DATA_DIR="\${KAIZOS_DATA_DIR:-\$HOME/.kaizos/evelyn_data}"
mkdir -p "\$DATA_DIR" 2>/dev/null || true
ROY3_ARGS=""
if [ -f "\$EVELYN_ROOT/models/evelyn_coding_echo.roy3" ]; then
  ROY3_ARGS="--bin \$EVELYN_ROOT/models/evelyn_coding_echo.roy3"
elif [ -f "\$EVELYN_ROOT/models/evelyn_coding_echo_micro.roy3" ]; then
  ROY3_ARGS="--bin \$EVELYN_ROOT/models/evelyn_coding_echo_micro.roy3"
fi
if command -v node >/dev/null 2>&1 && [ -f "\$EVELYN_ROOT/js/evelyn_cli.js" ]; then
  exec node "\$EVELYN_ROOT/js/evelyn_cli.js" --data "\$DATA_DIR" --quartet ${cmd} \$ROY3_ARGS "\$@"
elif [ -x "\$EVELYN_ROOT/c/out/evelyn" ]; then
  if [ \$# -gt 0 ]; then
    printf '%s\n/quit\n' "\$*" | "\$EVELYN_ROOT/c/out/evelyn"
    exit \$?
  fi
  exec "\$EVELYN_ROOT/c/out/evelyn"
else
  echo "KaizOS: neither node nor c/out/evelyn found in \$EVELYN_ROOT" >&2
  exit 1
fi
SHIMEOF
        chmod +x "$BIN_DIR/$cmd"
    done
    echo -e "  ${GREEN}OK${NC} Installed commands: ${WHITE}evelyn, kaizo, candor, phillips${NC} -> $BIN_DIR"

    # GPU env helper
    cat > "$HOME/.config/kaizos-gpu.sh" << GPUEOF
#!${SHEBANG}
export MESA_NO_ERROR=1
export GALLIUM_DRIVER=zink
export MESA_LOADER_DRIVER_OVERRIDE=zink
export TU_DEBUG=noconform
export ZINK_DESCRIPTORS=lazy
GPUEOF
    if [ "$GPU_DRIVER" = "freedreno" ] && [ "$LINUX_LOCAL" != "yes" ]; then
        echo "export VK_ICD_FILENAMES=\"${TERMUX_PREFIX}/share/vulkan/icd.d/freedreno_icd.aarch64.json\"" >> "$HOME/.config/kaizos-gpu.sh"
    fi
    chmod +x "$HOME/.config/kaizos-gpu.sh"

    # Shell profile: `? <question>`, `kaizos-gui`, and `command_not_found_handle`
    cat > "$HOME/.config/kaizos-shell.sh" << SHELLEOF
# KaizOS Shell-First Profile
export KAIZOS_EVELYN_ROOT="\${KAIZOS_EVELYN_ROOT:-${EVELYN_ROOT}}"
export KAIZOS_DATA_DIR="\${KAIZOS_DATA_DIR:-\$HOME/.kaizos/evelyn_data}"
case ":\$PATH:" in
  *":${BIN_DIR}:"*) ;;
  *) export PATH="${BIN_DIR}:\$PATH" ;;
esac
[ -f "\$HOME/.config/kaizos-gpu.sh" ] && . "\$HOME/.config/kaizos-gpu.sh" 2>/dev/null || true

'?'() {
  if [ \$# -eq 0 ]; then evelyn; else evelyn --ask "\$*"; fi
}

kaizos-gui() {
  evelyn --ask "/gui \${1:-8787}"
}

command_not_found_handle() {
  if [ \$# -ge 2 ] && command -v evelyn >/dev/null 2>&1; then
    printf '[KaizOS -> Evelyn] '
    evelyn --ask "\$*"
    return 0
  fi
  printf 'kaizos: %s: command not found (tip: prefix questions with ? or run evelyn)\n' "\$1" >&2
  return 127
}

if [ -n "\${PS1:-}" ] && [ -z "\${KAIZOS_BANNER_SHOWN:-}" ]; then
  export KAIZOS_BANNER_SHOWN=1
  printf '\033[0;36m[KaizOS]\033[0m Evelyn ready: type \033[1;32mevelyn\033[0m, \033[1;32m? <question>\033[0m, \033[1;32mkaizo\033[0m, \033[1;32mcandor\033[0m, \033[1;32mphillips\033[0m, or \033[1;32mkaizos-gui\033[0m\n'
fi
SHELLEOF

    touch "$HOME/.bashrc"
    if ! grep -q "kaizos-shell.sh" "$HOME/.bashrc" 2>/dev/null; then
        printf '\n# KaizOS immediate Evelyn CLI integration\n[ -f "$HOME/.config/kaizos-shell.sh" ] && . "$HOME/.config/kaizos-shell.sh"\n' >> "$HOME/.bashrc"
    fi

    # Start/stop LAN Ark scripts
    local LAN_FLAG=""
    [ "$INSTALL_LAN" = "yes" ] && LAN_FLAG=" --lan"
    cat > "$HOME/start-kaizos.sh" << STARTEOF
#!${SHEBANG}
command -v termux-wake-lock >/dev/null 2>&1 && termux-wake-lock
rm -f "${TERMUX_PREFIX}/var/run/dbus/session_bus_socket" 2>/dev/null || true
if command -v pulseaudio >/dev/null 2>&1 && command -v timeout >/dev/null 2>&1; then
  timeout 10 pulseaudio --start --exit-idle-time=-1 2>/dev/null || true
  timeout 5 pactl load-module module-native-protocol-tcp auth-ip-acl=127.0.0.1 auth-anonymous=1 2>/dev/null || true
fi
command -v sshd >/dev/null 2>&1 && { pgrep -x sshd >/dev/null 2>&1 || sshd 2>/dev/null || true; }
pkill -f "evelyn_gui_server.js" 2>/dev/null || true
nohup node "${EVELYN_ROOT}/tools/evelyn_gui_server.js" --port "\${1:-8787}"${LAN_FLAG} > "\$HOME/.kaizos/gui_server.log" 2>&1 &
sleep 1
PHONE_IP=\$(ip addr show wlan0 2>/dev/null | awk '/inet / {sub(/\/.*/, "", \$2); print \$2; exit}')
echo "[KaizOS] Evelyn Matrix Studio: http://\${PHONE_IP:-127.0.0.1}:\${1:-8787}/js/evelyn_matrix_gui.html"
command -v termux-open-url >/dev/null 2>&1 && termux-open-url "http://127.0.0.1:\${1:-8787}/js/evelyn_matrix_gui.html" >/dev/null 2>&1 || true
STARTEOF
    chmod +x "$HOME/start-kaizos.sh"

    cat > "$HOME/stop-kaizos.sh" << STOPEOF
#!${SHEBANG}
pkill -f "evelyn_gui_server.js" 2>/dev/null || true
command -v termux-wake-unlock >/dev/null 2>&1 && termux-wake-unlock 2>/dev/null || true
echo "[KaizOS] Background server stopped."
STOPEOF
    chmod +x "$HOME/stop-kaizos.sh"
}

# ============== ON-SCREEN TOUCH KEYBOARD EXTRA KEYS ==============
configure_touch_keyboard() {
    echo -e "\n${CYAN}[4/4] Configuring Android touch on-screen keyboard Extra Keys bar...${NC}"
    if [ "$INSTALL_KB" != "yes" ] || [ "$LINUX_LOCAL" = "yes" ]; then
        echo -e "  ${GRAY}~${NC}  Skipped Termux touch Extra Keys bar."
        return 0
    fi
    mkdir -p "$HOME/.termux"
    if [ -f "$HOME/.termux/termux.properties" ] && ! grep -q "KaizOS Touch" "$HOME/.termux/termux.properties" 2>/dev/null; then
        cp "$HOME/.termux/termux.properties" "$HOME/.termux/termux.properties.bak"
    fi
    cat > "$HOME/.termux/termux.properties" << 'KBEOF'
# KaizOS Touch On-Screen Keyboard Bar (~/.termux/termux.properties)
# Works with Android's built-in touch keyboard (0 MB X11/desktop bloat).
extra-keys-style = default
soft-keyboard-toggle-behavior = enable/disable
bell-character = ignore
extra-keys = [["ESC",{"key":"? ","display":"? Ask"},{"key":"evelyn ","display":"Evelyn"},{"key":"/gui","display":"/gui"},"UP","TAB","CTRL"],[{"key":"kaizo ","display":"Kaizo"},{"key":"candor ","display":"CandOR"},{"key":"phillips ","display":"Phillips++"},{"key":"/mode ","display":"/mode"},"LEFT","DOWN","RIGHT"]]
KBEOF
    if command -v termux-reload-settings >/dev/null 2>&1; then
        termux-reload-settings 2>/dev/null || true
    fi
    echo -e "  ${GREEN}OK${NC} Touch keyboard bar active: ${WHITE}[? Ask] [Evelyn] [/gui] [Kaizo] [CandOR] [Phillips++]${NC}"
}

main() {
    parse_args "$@"
    : > "$LOG_FILE" 2>/dev/null || LOG_FILE="/tmp/kaizos-setup.log"

    if [ "$LINUX_LOCAL" != "yes" ] && { [ ! -d "$TERMUX_PREFIX" ] || ! command -v pkg >/dev/null 2>&1; }; then
        echo -e "${YELLOW}Termux not detected — switching to standard POSIX Linux mode (--linux).${NC}"
        LINUX_LOCAL="yes"
    fi

    if command -v termux-wake-lock >/dev/null 2>&1; then
        termux-wake-lock
        trap 'termux-wake-unlock 2>/dev/null' EXIT
        trap 'echo; echo "Interrupted. Re-run to continue — completed steps are skipped."; exit 130' INT TERM
    fi

    echo -e "${CYAN}========================================================${NC}"
    echo -e "${WHITE}  KaizOS Shell-First Setup — Immediate Access to Evelyn ${NC}"
    echo -e "${CYAN}========================================================${NC}"
    detect_hardware
    install_termux_packages
    install_kaizos_shims
    configure_touch_keyboard

    echo ""
    echo -e "${GREEN}========================================================${NC}"
    echo -e "${WHITE}  KaizOS Ready! Open a shell or tap the keyboard bar:   ${NC}"
    echo -e "    ${GREEN}evelyn${NC}                    -> interactive Evelyn REPL"
    echo -e "    ${GREEN}? how do I purify water${NC}   -> instant one-shot answer"
    echo -e "    ${GREEN}kaizo${NC} | ${GREEN}candor${NC} | ${GREEN}phillips${NC} -> Sovereign Quartet CLIs"
    echo -e "    ${GREEN}kaizos-gui${NC}                -> Matrix GUI in phone browser"
    echo -e "    ${GREEN}bash ~/start-kaizos.sh${NC}    -> background LAN Ark server"
    echo -e "${GREEN}========================================================${NC}"
}

main "$@"
