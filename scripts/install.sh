#!/bin/sh
#
# VPSGUI installer for Linux distributions that have neither apt nor rpm (and a fallback for those
# that do). POSIX sh.
#
#   curl -fsSLo vpsgui-install.sh https://vpsgui.dev/install.sh && sudo sh vpsgui-install.sh
#
# That is one line, and it leaves the script on disk where you can read it (less vpsgui-install.sh)
# before or after. Run from a terminal with no options it opens a colourful text interface under the
# VPSGUI logo and the NGP Cloud sponsor banner (arrow keys or j/k, Enter, number keys, q): install or
# upgrade, pick a version, or remove. Piping the download straight into `sudo sh` is deliberately not
# the documented way: it executes whatever the URL returns at that moment, with no chance to inspect
# it. (If you do pipe it, nothing runs until the whole script has arrived, so a dropped connection
# cannot leave half an installer running as root.)
#
# Options (any of them skips the menu and acts at once; so does running without a terminal):
#   -y, --yes         install the latest release without asking
#   --version X.Y.Z   install that release instead of the latest
#   --tarball FILE    install from a local archive (offline / pre-downloaded); skips the download
#   --no-deps         do not install nginx/openssl/curl; fail if they are missing
#   --uninstall       stop the agent, unlink the site and delete the program files (keeps data)
#   --purge           with --uninstall, also delete the token, accounts and secrets (never backups)
#
# Environment: VPSGUI_BASE_URL overrides where the archive and SHA256SUMS are fetched from (a
# mirror, or an air-gapped host); it must then be paired with --version.
#
# What it does: checks the host can run the bundled Node.js 22 (systemd, glibc >= 2.28, a supported
# CPU), installs nginx/openssl/curl with the distro's package manager if they are missing,
# downloads the matching archive, verifies its SHA-256 against the release's SHA256SUMS, unpacks it
# over / and runs /opt/vpsgui/bin/vpsgui-setup, the same configuration step the .rpm uses.
#
# The checksum comes from the same release as the archive, so it proves the download is intact, not
# that the release is authentic. To verify authenticity, install through the signed apt/yum
# repositories instead.

set -eu

REPO="NotGamerPratham/vpsgui"
VERSION=""
TARBALL=""
DEPS=1
UNINSTALL=0
PURGE=0

die() { printf 'vpsgui-install: error: %s\n' "$*" >&2; exit 1; }
say() { printf 'vpsgui-install: %s\n' "$*"; }

# A release number goes into a download URL and a file name, so accept only what a release is called
# (1.2.3, 1.2.3-rc.1, 1.2.3+build) and nothing that could change the path: no slash, space or %.
valid_version() {
  case "$1" in ''|*[!0-9A-Za-z.+-]*|*..*) return 1 ;; esac
  case "$1" in [0-9]*.[0-9]*.[0-9]*) return 0 ;; *) return 1 ;; esac
}

# Which package manager owns vpsgui here, if any: prints .deb, .rpm, or nothing.
pkg_owner() {
  if command -v dpkg >/dev/null 2>&1 && dpkg -s vpsgui >/dev/null 2>&1; then printf '.deb'
  elif command -v rpm >/dev/null 2>&1 && rpm -q vpsgui >/dev/null 2>&1; then printf '.rpm'; fi
}

usage() {
  if [ -f "$0" ] && [ -r "$0" ]; then sed -n '2,/^set -eu/p' "$0" | sed '$d' | sed 's/^# \{0,1\}//'
  else printf 'vpsgui-install: options: -y --version X.Y.Z --tarball FILE --no-deps --uninstall --purge\nFull text: https://vpsgui.dev/install.sh\n'; fi
}

main() {
  GIVEN=$#
  while [ $# -gt 0 ]; do
    case "$1" in
      --version)   [ $# -ge 2 ] || die "--version needs a value"; VERSION="${2#v}"; valid_version "${VERSION}" || die "'${2}' is not a release number (expected something like 1.2.3)."; shift 2 ;;
      --tarball)   [ $# -ge 2 ] || die "--tarball needs a value"; TARBALL="$2"; shift 2 ;;
      -y|--yes)    shift ;;
      --no-deps)   DEPS=0; shift ;;
      --uninstall) UNINSTALL=1; shift ;;
      --purge)     PURGE=1; shift ;;
      -h|--help)   usage; exit 0 ;;
      *) die "unknown option: $1" ;;
    esac
  done

  [ "$(id -u)" -eq 0 ] || die "run as root (prefix with sudo)."
  [ "$(uname -s)" = Linux ] || die "Linux only."

  # --- menu ------------------------------------------------------------------------------------
  # A text interface, shown only when a person is at a terminal and gave no options. A script, CI job
  # or pipe has no terminal on stdin, so it never blocks on a question and behaves exactly as before.
  # Move with the arrow keys (or j/k), pick with Enter or a number, quit with q. A terminal that cannot
  # do that (TERM=dumb, narrower than 64 columns, no stty) gets the same screens as numbered prompts.
  if [ "${GIVEN}" -eq 0 ] && [ -t 0 ] && [ -t 1 ]; then
    # Colour: 256-colour where the terminal says it has it, the 8 basic colours otherwise, none at all
    # for NO_COLOR or TERM=dumb. B bold, D dim, G green, R red, Y yellow, BC border, TI title,
    # SL the highlighted row, C1..C6 the logo gradient (blue to magenta).
    esc() { printf '\033[%sm' "$1"; }
    if [ -n "${NO_COLOR:-}" ] || [ "${TERM:-dumb}" = dumb ]; then
      B=""; D=""; G=""; R=""; Y=""; BC=""; TI=""; SL=""; Z=""
      COLOR256=0; C1=""; C2=""; C3=""; C4=""; C5=""; C6=""
    else
      B="$(esc 1)"; D="$(esc 2)"; Z="$(esc 0)"
      case "${TERM}${COLORTERM:-}" in
        *256color*|*truecolor*|*24bit*)
          G="$(esc '38;5;83')"; R="$(esc '38;5;203')"; Y="$(esc '38;5;220')"; BC="$(esc '38;5;39')"
          TI="$(esc '1;38;5;213')"; SL="$(esc '1;38;5;16;48;5;45')"
          COLOR256=1; C1="$(esc '1;38;5;39')"; C2="$(esc '1;38;5;75')"; C3="$(esc '1;38;5;111')"
          C4="$(esc '1;38;5;141')"; C5="$(esc '1;38;5;177')"; C6="$(esc '1;38;5;213')" ;;
        *)
          G="$(esc 32)"; R="$(esc 31)"; Y="$(esc 33)"; BC="$(esc 34)"
          TI="$(esc '1;35')"; SL="$(esc '1;30;46')"
          COLOR256=0; C1="$(esc '1;36')"; C2="$(esc '1;34')"; C3="$(esc '1;35')"
          C4="$(esc '1;36')"; C5="$(esc '1;34')"; C6="$(esc '1;35')" ;;
      esac
    fi
    ESC="$(printf '\033')"
    NL='
'
    RAW=0; SAVED=""; ROWS=0
    if [ "${TERM:-dumb}" != dumb ] && command -v stty >/dev/null 2>&1 && command -v dd >/dev/null 2>&1; then
      SZ="$(stty size 2>/dev/null)"; COLS="${SZ#* }"; ROWS="${SZ% *}"
      # The frame is 64 columns by up to 10 rows and is redrawn by moving the cursor up; on anything
      # smaller the redraw would scroll and garble, so those terminals get numbered prompts instead.
      if [ "${COLS:-0}" -ge 64 ] 2>/dev/null && [ "${ROWS:-0}" -ge 14 ] 2>/dev/null; then SAVED="$(stty -g 2>/dev/null)" && RAW=1; fi
    fi
    # Whatever happens, give the terminal back as it was: echo on, cursor visible.
    tty_restore() { if [ -n "${SAVED}" ]; then stty "${SAVED}" 2>/dev/null || true; fi; if [ "${RAW}" = 1 ]; then printf '\033[?25h'; fi; }
    trap 'tty_restore' EXIT
    trap 'tty_restore; printf "\n"; exit 130' INT TERM

    ask() { printf '%s' "$1"; IFS= read -r REPLY || { printf '\n'; die "no input; aborting."; }; }

    # One key press into KEY: up, down, enter, quit, or the character itself.
    readkey() {
      KEY="$(dd bs=1 count=1 2>/dev/null; echo x)"; KEY="${KEY%x}"
      case "${KEY}" in
        "${ESC}")
          # An arrow key is ESC [ A. Over a slow link the three bytes can arrive apart, so wait 0.3s for
          # the rest, and treat a lone ESC (or anything unrecognised) as "no key" rather than as quit:
          # q is the way out, and a jittery SSH session must never end the installer by itself.
          stty min 0 time 3; REST="$(dd bs=1 count=2 2>/dev/null; echo x)"; REST="${REST%x}"; stty min 1 time 0
          case "${REST}" in "[A"|"OA") KEY=up ;; "[B"|"OB") KEY=down ;; *) KEY=other ;; esac ;;
        "${NL}"|"$(printf '\r')") KEY=enter ;;
        "") KEY=quit ;;                                  # end of input
        q|Q) KEY=quit ;;
        k) KEY=up ;;
        j) KEY=down ;;
      esac
    }

    # A boxed row: style, then plain text padded to the box width (padding is counted before colour).
    rule() { printf '  %s+----------------------------------------------------------+%s\033[K\n' "${BC}" "${Z}"; }
    row()  { printf '  %s|%s %s%-56.56s%s %s|%s\033[K\n' "${BC}" "${Z}" "$1" "$2" "${Z}" "${BC}" "${Z}"; }
    # An item row: label and detail in their own colours; the chosen row is a solid bar.
    item_row() {
      if [ "$1" = 1 ]; then
        printf '  %s|%s %s> %-26.26s %-27.27s%s %s|%s\033[K\n' "${BC}" "${Z}" "${SL}" "$2" "$3" "${Z}" "${BC}" "${Z}"
      else
        printf '  %s|%s   %s%-26.26s%s %s%-27.27s%s %s|%s\033[K\n' "${BC}" "${Z}" "${B}" "$2" "${Z}" "${D}" "$3" "${Z}" "${BC}" "${Z}"
      fi
    }
    hint_row() {
      printf '  %s|%s %sUp/Down%s move   %sEnter%s choose   %s1-%s%s jump   %sq%s quit          %s|%s\033[K\n' \
        "${BC}" "${Z}" "${Y}" "${Z}${D}" "${Z}${Y}" "${Z}${D}" "${Z}${Y}" "$1" "${Z}${D}" "${Z}${Y}" "${Z}${D}" "${Z}${BC}" "${Z}"
    }

    # The logo, a blue-to-magenta gradient across the six letters.
    logo() {
      printf '\n'
      printf '  %s%s%s%s%s%s%s%s%s%s%s%s%s\n' "${C1}" '__     __' "${C2}" ' ____  ' "${C3}" ' ____  ' "${C4}" '  ____ ' "${C5}" ' _   _ ' "${C6}" ' ___ ' "${Z}"
      printf '  %s%s%s%s%s%s%s%s%s%s%s%s%s\n' "${C1}" '\ \   / /' "${C2}" '|  _ \ ' "${C3}" '/ ___| ' "${C4}" ' / ___|' "${C5}" '| | | |' "${C6}" '|_ _|' "${Z}"
      printf '  %s%s%s%s%s%s%s%s%s%s%s%s%s\n' "${C1}" ' \ \ / / ' "${C2}" '| |_) |' "${C3}" '\___ \ ' "${C4}" '| |  _ ' "${C5}" '| | | |' "${C6}" ' | | ' "${Z}"
      printf '  %s%s%s%s%s%s%s%s%s%s%s%s%s\n' "${C1}" '  \ V /  ' "${C2}" '|  __/ ' "${C3}" ' ___) |' "${C4}" '| |_| |' "${C5}" '| |_| |' "${C6}" ' | | ' "${Z}"
      printf '  %s%s%s%s%s%s%s%s%s%s%s%s%s\n' "${C1}" '   \_/   ' "${C2}" '|_|    ' "${C3}" '|____/ ' "${C4}" ' \____|' "${C5}" ' \___/ ' "${C6}" '|___|' "${Z}"
      printf '  %sVPS management console  -  installer%s\n\n' "${D}" "${Z}"
    }

    # tui_select TITLE SUBTITLE "label|detail" ...   ->  SEL = chosen number, or 0 for quit.
    tui_select() {
      T="$1"; S="$2"; shift 2; N=$#; SEL=1; FIRST=1
      if [ "${RAW}" = 0 ]; then
        printf '\n  %s%s%s\n  %s\n\n' "${B}" "${T}" "${Z}" "${S}"
        i=1; for item in "$@"; do printf '    %s) %s\n' "${i}" "${item%%|*}"; i=$((i + 1)); done
        printf '    q) Quit\n\n'
        ask "  Choose [1]: "
        case "${REPLY:-1}" in q|Q) SEL=0 ;; *[!0-9]*) die "unknown choice '${REPLY}'." ;; *) SEL="${REPLY}"; [ "${SEL}" -ge 1 ] && [ "${SEL}" -le "${N}" ] || die "unknown choice '${REPLY}'." ;; esac
        return 0
      fi
      stty -icanon -echo min 1 time 0
      printf '\033[?25l'
      while :; do
        [ "${FIRST}" = 1 ] || printf '\033[%dA' "$((N + 6))"
        FIRST=0
        rule; row "${TI}" "${T}"; row "${G}" "${S}"; rule
        i=1
        for item in "$@"; do
          if [ "${i}" -eq "${SEL}" ]; then item_row 1 "${item%%|*}" "${item#*|}"; else item_row 0 "${item%%|*}" "${item#*|}"; fi
          i=$((i + 1))
        done
        hint_row "${N}"; rule
        readkey
        case "${KEY}" in
          up)    if [ "${SEL}" -gt 1 ]; then SEL=$((SEL - 1)); else SEL="${N}"; fi ;;
          down)  if [ "${SEL}" -lt "${N}" ]; then SEL=$((SEL + 1)); else SEL=1; fi ;;
          enter) break ;;
          quit)  SEL=0; break ;;
          [1-9]) if [ "${KEY}" -le "${N}" ]; then SEL="${KEY}"; break; fi ;;
        esac
      done
      # Wipe the frame: the next screen takes its place instead of stacking under a stale copy.
      printf '\033[%dA\033[J' "$((N + 6))"
      stty "${SAVED}" 2>/dev/null || true
      printf '\033[?25h'
    }

    # The hosting sponsor, in the logo's own colours: the NGP Cloud mark as half-block pixels (UTF-8
    # and 256 colours), or two plain lines where the terminal or its height cannot take it. NGP Cloud
    # is run by VPSGUI's author, so every surface that shows it says so.
    sponsor_art() { cat <<'ART'
          \0033[0m\0033[38;5;17m▄\0033[0m\0033[38;5;17;48;5;238m▀\0033[0m\0033[38;5;17;48;5;231m▀▀▀\0033[0m\0033[38;5;236m▄▄\0033[0m         \0033[0m
     \0033[0m\0033[38;5;17m▄▄▄▄\0033[0m\0033[38;5;17;48;5;23m▀\0033[0m\0033[38;5;67;48;5;117m▀\0033[0m\0033[38;5;189;48;5;74m▀\0033[0m\0033[38;5;189;48;5;38m▀▀\0033[0m\0033[38;5;255;48;5;153m▀\0033[0m\0033[38;5;255;48;5;231m▀\0033[0m\0033[38;5;17;48;5;248m▀\0033[0m\0033[38;5;238;48;5;237m▀\0033[0m\0033[38;5;237m▄\0033[0m       \0033[0m
   \0033[0m\0033[38;5;237m▄\0033[0m\0033[38;5;237;48;5;17m▀\0033[0m\0033[38;5;17;48;5;32m▀\0033[0m\0033[38;5;195;48;5;74m▀\0033[0m\0033[38;5;231;48;5;189m▀▀\0033[0m\0033[38;5;74;48;5;231m▀\0033[0m\0033[38;5;38;48;5;38m▀▀▀▀▀\0033[0m\0033[38;5;117;48;5;38m▀\0033[0m\0033[38;5;250;48;5;117m▀\0033[0m\0033[38;5;239;48;5;231m▀▀\0033[0m\0033[38;5;17;48;5;66m▀\0033[0m\0033[38;5;17;48;5;237m▀\0033[0m\0033[38;5;237m▄\0033[0m    \0033[0m
  \0033[0m\0033[38;5;239m▄\0033[0m\0033[38;5;236;48;5;17m▀\0033[0m\0033[38;5;25;48;5;24m▀\0033[0m\0033[38;5;38;48;5;32m▀\0033[0m\0033[38;5;38;48;5;38m▀▀▀\0033[0m\0033[38;5;153;48;5;38m▀\0033[0m\0033[38;5;195;48;5;153m▀\0033[0m\0033[38;5;38;48;5;81m▀\0033[0m\0033[38;5;38;48;5;38m▀▀\0033[0m\0033[38;5;38;48;5;74m▀\0033[0m\0033[38;5;117;48;5;74m▀\0033[0m\0033[38;5;153;48;5;38m▀▀▀\0033[0m\0033[38;5;231;48;5;195m▀\0033[0m\0033[38;5;103;48;5;231m▀\0033[0m\0033[38;5;236;48;5;66m▀\0033[0m\0033[38;5;236m▄\0033[0m   \0033[0m
\0033[38;5;17;48;5;17m▀\0033[0m\0033[38;5;17;48;5;67m▀\0033[0m\0033[38;5;17;48;5;109m▀\0033[0m\0033[38;5;17;48;5;67m▀\0033[0m\0033[38;5;24;48;5;17m▀\0033[0m\0033[38;5;25;48;5;17m▀\0033[0m\0033[38;5;32;48;5;17m▀▀▀▀▀▀▀▀▀▀▀\0033[0m\0033[38;5;38;48;5;17m▀▀▀\0033[0m\0033[38;5;253;48;5;17m▀\0033[0m\0033[38;5;146;48;5;17m▀\0033[0m\0033[38;5;17;48;5;17m▀▀▀\0033[0m\0033[38;5;236m▄\0033[0m
\0033[38;5;17;48;5;17m▀\0033[0m\0033[38;5;31;48;5;31m▀\0033[0m\0033[38;5;38;48;5;38m▀\0033[0m\0033[38;5;74;48;5;38m▀\0033[0m\0033[38;5;60;48;5;74m▀\0033[0m\0033[38;5;17;48;5;238m▀\0033[0m\0033[38;5;23;48;5;23m▀\0033[0m\0033[38;5;38;48;5;32m▀▀\0033[0m\0033[38;5;237;48;5;237m▀\0033[0m\0033[38;5;231;48;5;231m▀▀\0033[0m\0033[38;5;231;48;5;255m▀▀▀▀\0033[0m\0033[38;5;145;48;5;247m▀\0033[0m\0033[38;5;103;48;5;102m▀\0033[0m\0033[38;5;231;48;5;255m▀▀▀▀▀\0033[0m\0033[38;5;231;48;5;231m▀\0033[0m\0033[38;5;250;48;5;250m▀\0033[0m\0033[38;5;237;48;5;237m▀\0033[0m
\0033[38;5;17;48;5;17m▀\0033[0m\0033[38;5;31;48;5;31m▀\0033[0m\0033[38;5;38;48;5;38m▀▀\0033[0m\0033[38;5;38;48;5;32m▀\0033[0m\0033[38;5;110;48;5;38m▀\0033[0m\0033[38;5;24;48;5;74m▀\0033[0m\0033[38;5;26;48;5;26m▀▀\0033[0m\0033[38;5;237;48;5;237m▀\0033[0m\0033[38;5;231;48;5;231m▀\0033[0m\0033[38;5;254;48;5;254m▀\0033[0m\0033[38;5;17;48;5;17m▀\0033[0m\0033[38;5;17;48;5;60m▀\0033[0m\0033[38;5;17;48;5;251m▀▀\0033[0m\0033[38;5;17;48;5;103m▀\0033[0m\0033[38;5;24;48;5;24m▀\0033[0m\0033[38;5;32;48;5;32m▀▀\0033[0m\0033[38;5;17;48;5;17m▀▀\0033[0m\0033[38;5;103;48;5;103m▀\0033[0m\0033[38;5;231;48;5;231m▀\0033[0m\0033[38;5;250;48;5;250m▀\0033[0m\0033[38;5;236;48;5;17m▀\0033[0m
\0033[38;5;17;48;5;17m▀\0033[0m\0033[38;5;31;48;5;25m▀\0033[0m\0033[38;5;38;48;5;26m▀\0033[0m\0033[38;5;32;48;5;25m▀\0033[0m\0033[38;5;25;48;5;17m▀\0033[0m\0033[38;5;32;48;5;25m▀\0033[0m\0033[38;5;32;48;5;26m▀\0033[0m\0033[38;5;26;48;5;26m▀▀\0033[0m\0033[38;5;237;48;5;237m▀\0033[0m\0033[38;5;189;48;5;153m▀\0033[0m\0033[38;5;152;48;5;116m▀\0033[0m\0033[38;5;17;48;5;17m▀\0033[0m\0033[38;5;66;48;5;17m▀\0033[0m\0033[38;5;189;48;5;60m▀\0033[0m\0033[38;5;189;48;5;153m▀\0033[0m\0033[38;5;109;48;5;67m▀\0033[0m\0033[38;5;24;48;5;24m▀\0033[0m\0033[38;5;32;48;5;32m▀▀\0033[0m\0033[38;5;251;48;5;153m▀▀\0033[0m\0033[38;5;253;48;5;153m▀\0033[0m\0033[38;5;231;48;5;153m▀\0033[0m\0033[38;5;250;48;5;17m▀\0033[0m\0033[38;5;17;48;5;17m▀\0033[0m
\0033[38;5;17;48;5;17m▀\0033[0m\0033[38;5;25;48;5;25m▀\0033[0m\0033[38;5;26;48;5;26m▀\0033[0m\0033[38;5;25;48;5;25m▀\0033[0m\0033[38;5;17;48;5;17m▀\0033[0m\0033[38;5;23;48;5;17m▀\0033[0m\0033[38;5;26;48;5;24m▀\0033[0m\0033[38;5;26;48;5;26m▀▀\0033[0m\0033[38;5;237;48;5;237m▀\0033[0m\0033[38;5;153;48;5;153m▀\0033[0m\0033[38;5;152;48;5;153m▀\0033[0m\0033[38;5;67;48;5;153m▀▀\0033[0m\0033[38;5;109;48;5;153m▀\0033[0m\0033[38;5;153;48;5;153m▀\0033[0m\0033[38;5;67;48;5;67m▀\0033[0m\0033[38;5;24;48;5;66m▀\0033[0m\0033[38;5;74;48;5;153m▀\0033[0m\0033[38;5;74;48;5;152m▀\0033[0m\0033[38;5;67;48;5;17m▀▀▀▀\0033[0m\0033[38;5;17;48;5;17m▀\0033[0m\0033[38;5;17m▀\0033[0m
\0033[38;5;17;48;5;17m▀\0033[0m\0033[38;5;24;48;5;17m▀\0033[0m\0033[38;5;25;48;5;17m▀\0033[0m\0033[38;5;24;48;5;17m▀\0033[0m\0033[38;5;17;48;5;17m▀▀▀\0033[0m\0033[38;5;25;48;5;17m▀▀\0033[0m\0033[38;5;236;48;5;17m▀\0033[0m\0033[38;5;109;48;5;17m▀▀▀▀▀▀\0033[0m\0033[38;5;60;48;5;17m▀▀\0033[0m\0033[38;5;103;48;5;17m▀\0033[0m\0033[38;5;67;48;5;17m▀\0033[0m\0033[38;5;17;48;5;17m▀▀▀▀\0033[0m  \0033[0m
\0033[38;5;17m▀\0033[0m\0033[38;5;17;48;5;17m▀\0033[0m\0033[38;5;24;48;5;26m▀\0033[0m\0033[38;5;17;48;5;24m▀\0033[0m\0033[38;5;60;48;5;103m▀\0033[0m\0033[38;5;250;48;5;240m▀\0033[0m\0033[38;5;60;48;5;235m▀\0033[0m\0033[38;5;249;48;5;252m▀\0033[0m\0033[38;5;17;48;5;237m▀\0033[0m\0033[38;5;238;48;5;60m▀\0033[0m\0033[38;5;251;48;5;102m▀\0033[0m\0033[38;5;248;48;5;251m▀\0033[0m\0033[38;5;60;48;5;244m▀\0033[0m\0033[38;5;60;48;5;66m▀\0033[0m\0033[38;5;103;48;5;145m▀\0033[0m\0033[38;5;103;48;5;248m▀\0033[0m\0033[38;5;251;48;5;66m▀\0033[0m\0033[38;5;240;48;5;102m▀\0033[0m\0033[38;5;248;48;5;103m▀\0033[0m\0033[38;5;145;48;5;252m▀\0033[0m\0033[38;5;237;48;5;240m▀\0033[0m\0033[38;5;17;48;5;24m▀\0033[0m\0033[38;5;23;48;5;25m▀\0033[0m\0033[38;5;17;48;5;17m▀\0033[0m  \0033[0m
 \0033[0m\0033[38;5;17m▀\0033[0m\0033[38;5;23;48;5;17m▀\0033[0m\0033[38;5;17;48;5;17m▀\0033[0m\0033[38;5;239;48;5;17m▀\0033[0m\0033[38;5;103;48;5;17m▀\0033[0m\0033[38;5;240;48;5;17m▀\0033[0m\0033[38;5;103;48;5;17m▀▀\0033[0m\0033[38;5;236;48;5;17m▀\0033[0m\0033[38;5;103;48;5;17m▀\0033[0m\0033[38;5;60;48;5;17m▀\0033[0m\0033[38;5;238;48;5;17m▀\0033[0m\0033[38;5;103;48;5;17m▀\0033[0m\0033[38;5;240;48;5;17m▀\0033[0m\0033[38;5;60;48;5;17m▀\0033[0m\0033[38;5;103;48;5;17m▀\0033[0m\0033[38;5;238;48;5;17m▀\0033[0m\0033[38;5;102;48;5;17m▀\0033[0m\0033[38;5;103;48;5;17m▀\0033[0m\0033[38;5;236;48;5;17m▀\0033[0m\0033[38;5;17;48;5;17m▀\0033[0m\0033[38;5;23m▀\0033[0m\0033[38;5;17m▀\0033[0m  \0033[0m
ART
    }
    sponsor() {
      case "${LC_ALL:-${LC_CTYPE:-${LANG:-}}}" in *[Uu][Tt][Ff]-8*|*[Uu][Tt][Ff]8*) UTF=1 ;; *) UTF=0 ;; esac
      if [ "${UTF}" = 1 ] && [ "${COLOR256}" = 1 ] && [ "${ROWS:-0}" -ge 36 ]; then
        sponsor_art | {
          i=0
          while IFS= read -r L; do
            printf '  %b' "${L}"
            case "${i}" in
              3) printf '   %sHosting sponsored by%s' "${D}" "${Z}" ;;
              4) printf '   %sNGP Cloud%s' "${C2}" "${Z}" ;;
              5) printf '   VPS, game and bot hosting' ;;
              6) printf '   Servers in Mumbai' ;;
              7) printf '   %sngpcloud.in%s' "${BC}" "${Z}" ;;
              9) printf '   %sNGP Cloud is run by%s' "${D}" "${Z}" ;;
              10) printf "   %sVPSGUI's author.%s" "${D}" "${Z}" ;;
            esac
            printf '\n'
            i=$((i + 1))
          done
        }
        printf '\n'
      else
        printf '  %sHosting sponsored by%s %sNGP Cloud%s %s- ngpcloud.in%s\n' "${D}" "${Z}" "${C2}" "${Z}" "${BC}" "${Z}"
        printf "  %sNGP Cloud is run by VPSGUI's author.%s\n\n" "${D}" "${Z}"
      fi
    }

    OS="$(. /etc/os-release 2>/dev/null && printf '%s' "${PRETTY_NAME:-Linux}")"
    # What is on this host: a release tarball install records its version; a package belongs to apt or
    # rpm; anything else with an agent or unit file is a source install (run.sh), which this script
    # reports honestly instead of calling it "not installed".
    HAVE=""
    [ -f /opt/vpsgui/VERSION ] && HAVE="$(head -n1 /opt/vpsgui/VERSION)"
    case "$(pkg_owner)" in .deb) HAVE="${HAVE:-installed} (.deb)" ;; .rpm) HAVE="${HAVE:-installed} (.rpm)" ;; esac
    if [ -z "${HAVE}" ] && { [ -f /etc/systemd/system/vpsgui-agent.service ] || [ -f /opt/vpsgui/agent/server.js ]; }; then HAVE="from source"; fi
    if [ -n "${HAVE}" ]; then STATE="installed ${HAVE}"; LABEL="Upgrade|to the latest release"; else STATE="not installed"; LABEL="Install|the latest release"; fi

    logo
    sponsor
    tui_select "VPSGUI installer" "${OS}, $(uname -m), ${STATE}" \
      "${LABEL}" \
      "Install a version|pick one, e.g. 1.2.3" \
      "Remove|keep the token and accounts" \
      "Remove everything|deletes token and accounts"
    case "${SEL}" in
      1) WHAT="the latest release" ;;
      2) ask "  Version (for example 1.2.3): "; VERSION="${REPLY#v}"
         valid_version "${VERSION}" || die "'${REPLY}' is not a release number (expected something like 1.2.3)."
         WHAT="version ${VERSION}" ;;
      3) UNINSTALL=1; WHAT="remove VPSGUI, keeping its data" ;;
      4) UNINSTALL=1; PURGE=1; WHAT="remove VPSGUI and delete its data"
         printf '  %sThis deletes the agent token and every dashboard account. Backups are kept.%s\n' "${R}" "${Z}"
         ask "  Type purge to continue: "; [ "${REPLY}" = purge ] || die "cancelled." ;;
      *) say "nothing changed."; exit 0 ;;
    esac
    if [ "${UNINSTALL}" = 0 ]; then WHAT="install ${WHAT}, SHA-256 verified"; fi
    tui_select "Ready?" "${WHAT}" "Continue|go ahead" "Cancel|change nothing"
    [ "${SEL}" = 1 ] || { say "nothing changed."; exit 0; }
    say "${WHAT}"
    tty_restore
    trap - EXIT INT TERM
  fi

  # --- uninstall -------------------------------------------------------------------------------
  if [ "${UNINSTALL}" = 1 ]; then
    # A package owns its files. Deleting them behind apt's or rpm's back leaves a package database that
    # says vpsgui is installed when it is not, so send the operator to the package manager instead.
    case "$(pkg_owner)" in
      .deb) die "vpsgui is installed as a .deb. Remove it with 'sudo apt remove vpsgui' (or 'sudo apt purge vpsgui' to delete its data too)." ;;
      .rpm) die "vpsgui is installed as an .rpm. Remove it with 'sudo dnf remove vpsgui'." ;;
    esac
    if [ -x /opt/vpsgui/bin/vpsgui-setup ]; then /opt/vpsgui/bin/vpsgui-setup remove || true; fi
    rm -f /etc/systemd/system/vpsgui-agent.service
    rm -rf /opt/vpsgui/node /opt/vpsgui/bin /opt/vpsgui/VERSION /opt/vpsgui/agent/server.js \
           /opt/vpsgui/agent/server.cjs /opt/vpsgui/agent/package.json \
           /var/www/vpsgui /usr/share/vpsgui /usr/share/doc/vpsgui
    if [ -d /run/systemd/system ]; then systemctl daemon-reload >/dev/null 2>&1 || true; fi
    if [ "${PURGE}" = 1 ]; then
      rm -rf /opt/vpsgui /etc/nginx/sites-available/vpsgui /etc/nginx/conf.d/vpsgui.conf.disabled
      say "purged. /var/backups/vpsgui was left alone."
    else
      say "removed. Token and accounts are kept in /opt/vpsgui/agent; add --purge to delete them."
    fi
    exit 0
  fi

  # --- host checks -----------------------------------------------------------------------------
  case "$(uname -m)" in
    x86_64|amd64)  NODE_ARCH=x64 ;;
    aarch64|arm64) NODE_ARCH=arm64 ;;
    armv7*)        NODE_ARCH=armv7l ;;
    *) die "unsupported CPU '$(uname -m)'. Supported: x86_64, aarch64, armv7l." ;;
  esac

  [ -d /run/systemd/system ] || die "systemd is not running. VPSGUI's agent is installed as a systemd service."

  # The bundled Node.js is linked against glibc. musl distros (Alpine, Void-musl) cannot run it.
  if command -v ldd >/dev/null 2>&1 && ldd --version 2>&1 | grep -qi musl; then
    die "this distribution uses musl libc (e.g. Alpine). The bundled Node.js needs glibc >= 2.28."
  fi
  GLIBC="$(getconf GNU_LIBC_VERSION 2>/dev/null | awk '{print $2}')"
  [ -n "${GLIBC}" ] || die "could not determine the glibc version; the bundled Node.js needs glibc >= 2.28."
  GL_MAJ="${GLIBC%%.*}"; GL_MIN="${GLIBC#*.}"; GL_MIN="${GL_MIN%%.*}"
  if [ "${GL_MAJ}" -lt 2 ] || { [ "${GL_MAJ}" -eq 2 ] && [ "${GL_MIN}" -lt 28 ]; }; then
    die "glibc ${GLIBC} is too old; the bundled Node.js needs >= 2.28 (Debian 10, RHEL/CentOS 8, Ubuntu 20.04 or newer)."
  fi

  # --- dependencies ----------------------------------------------------------------------------
  need_pkgs=""
  command -v nginx   >/dev/null 2>&1 || need_pkgs="${need_pkgs} nginx"
  command -v openssl >/dev/null 2>&1 || need_pkgs="${need_pkgs} openssl"
  if [ -z "${TARBALL}" ]; then command -v curl >/dev/null 2>&1 || need_pkgs="${need_pkgs} curl"; fi

  if [ -n "${need_pkgs}" ]; then
    [ "${DEPS}" = 1 ] || die "missing:${need_pkgs} (and --no-deps was given)."
    say "installing${need_pkgs} ..."
    if   command -v apt-get >/dev/null 2>&1; then DEBIAN_FRONTEND=noninteractive apt-get update -qq && DEBIAN_FRONTEND=noninteractive apt-get install -y ${need_pkgs}
    elif command -v dnf     >/dev/null 2>&1; then dnf install -y ${need_pkgs}
    elif command -v yum     >/dev/null 2>&1; then yum install -y ${need_pkgs}
    elif command -v zypper  >/dev/null 2>&1; then zypper --non-interactive install ${need_pkgs}
    elif command -v pacman  >/dev/null 2>&1; then pacman -Sy --noconfirm ${need_pkgs}
    else die "no known package manager (apt, dnf, yum, zypper, pacman). Install${need_pkgs} yourself and re-run."
    fi
  fi

  # --- fetch -----------------------------------------------------------------------------------
  WORK="$(mktemp -d)"
  trap 'rm -rf "${WORK}"' EXIT

  if [ -z "${TARBALL}" ]; then
    if [ -n "${VPSGUI_BASE_URL:-}" ] && [ -z "${VERSION}" ]; then
      die "VPSGUI_BASE_URL is set, so --version X.Y.Z is required."
    fi
    if [ -z "${VERSION}" ]; then
      # Not /releases/latest: this repository also publishes desktop app releases (terminal-vX.Y.Z),
      # and GitHub's "latest" may be one of those. Read the release list and take the newest console
      # release, whose tag is a bare vX.Y.Z.
      VERSION="$(curl -fsSL "https://api.github.com/repos/${REPO}/releases?per_page=100" 2>/dev/null | sed -n 's#.*"tag_name": *"v\([0-9][^"]*\)".*#\1#p' | head -n 1)"
      [ -n "${VERSION}" ] || die "no published release found at https://github.com/${REPO}/releases (or GitHub could not be reached). Pass --version X.Y.Z, or install from source: https://github.com/${REPO}#setup"
      valid_version "${VERSION}" || die "GitHub returned an unexpected release name '${VERSION}'; pass --version X.Y.Z."
    fi
    FILE="vpsgui-${VERSION}-linux-${NODE_ARCH}.tar.gz"
    BASE="${VPSGUI_BASE_URL:-https://github.com/${REPO}/releases/download/v${VERSION}}"
    say "downloading ${FILE} ..."
    curl -fSL --retry 3 -o "${WORK}/${FILE}" "${BASE}/${FILE}" || die "download failed: ${BASE}/${FILE}"
    curl -fsSL --retry 3 -o "${WORK}/SHA256SUMS" "${BASE}/SHA256SUMS" || die "could not fetch ${BASE}/SHA256SUMS"
    WANT="$(awk -v f="${FILE}" '$2 == f || $2 == "*" f {print $1}' "${WORK}/SHA256SUMS")"
    [ -n "${WANT}" ] || die "${FILE} is not listed in SHA256SUMS."
    GOT="$(sha256sum "${WORK}/${FILE}" | awk '{print $1}')"
    [ "${WANT}" = "${GOT}" ] || die "checksum mismatch for ${FILE} (expected ${WANT}, got ${GOT}); not installing."
    say "checksum OK."
    TARBALL="${WORK}/${FILE}"
  fi
  [ -f "${TARBALL}" ] || die "no such file: ${TARBALL}"
  case "$(basename "${TARBALL}")" in
    *"-${NODE_ARCH}.tar.gz") ;;
    *) die "$(basename "${TARBALL}") is not built for this CPU (${NODE_ARCH})." ;;
  esac

  # --- install ---------------------------------------------------------------------------------
  # Refuse to overwrite an apt/rpm-managed install: two owners of /opt/vpsgui is how files get lost.
  if command -v dpkg >/dev/null 2>&1 && dpkg -s vpsgui >/dev/null 2>&1; then
    die "vpsgui is already installed as a .deb. Use apt to upgrade, or 'apt remove vpsgui' first."
  fi
  if command -v rpm >/dev/null 2>&1 && rpm -q vpsgui >/dev/null 2>&1; then
    die "vpsgui is already installed as an .rpm. Use dnf/yum to upgrade, or remove it first."
  fi

  # Refuse an archive that tries to write outside the install paths, whoever built it.
  if tar -tzf "${TARBALL}" | grep -E '(^|/)\.\.(/|$)|^/' >/dev/null; then
    die "the archive contains unsafe paths; not installing."
  fi

  # Stop the agent before replacing the binary it is running.
  systemctl stop vpsgui-agent >/dev/null 2>&1 || true

  say "unpacking ..."
  # --no-overwrite-dir: keep the mode and owner of directories that already exist (/, /usr, /etc,
  # /var ...). Without it tar applies the archive's directory entries to the live system, which once
  # turned / into 0700 and locked every non-root process out of the filesystem.
  tar -xzf "${TARBALL}" -C / --no-same-owner --no-overwrite-dir
  chmod 0755 /opt/vpsgui/bin/vpsgui-setup /opt/vpsgui/node/bin/node
  # A glibc that clears the floor is necessary but not proof; run the binary once.
  /opt/vpsgui/node/bin/node -e 'process.exit(0)' >/dev/null 2>&1 \
    || die "the bundled Node.js does not run on this host (check libstdc++: GLIBCXX 3.4.21, or 3.4.26 on armv7l)."

  /opt/vpsgui/bin/vpsgui-setup configure
  say "done."
}

main "$@"
