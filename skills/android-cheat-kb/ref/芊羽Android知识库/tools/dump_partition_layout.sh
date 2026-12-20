#!/system/bin/sh
# Dump the partition layout and boot state of an authorised test device.
#
# Usage (host):  adb shell sh dump_partition_layout.sh > layout.json
# Usage (device): su -c "sh /data/local/tmp/dump_partition_layout.sh"
#
# Read-only. No partition is written.

set -u

json_escape() {
    printf '%s' "$1" | tr -d '\r' | sed 's/\\/\\\\/g; s/"/\\"/g'
}

section() {
    # $1 = label, $2 = command
    printf '  "%s": "' "$1"
    out=$($2 2>/dev/null | head -c 20000)
    json_escape "$out"
    printf '",\n'
}

printf '{\n'
printf '  "collected_at": "%s",\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ 2>/dev/null || echo unknown)"
printf '  "model": "%s",\n' "$(getprop ro.product.model)"
printf '  "device": "%s",\n' "$(getprop ro.product.device)"
printf '  "rom": "%s",\n' "$(getprop ro.build.display.id)"
printf '  "fingerprint": "%s",\n' "$(getprop ro.build.fingerprint)"
printf '  "sdk": "%s",\n' "$(getprop ro.build.version.sdk)"
printf '  "security_patch": "%s",\n' "$(getprop ro.build.version.security_patch)"
printf '  "slot_suffix": "%s",\n' "$(getprop ro.boot.slot_suffix)"
printf '  "slot_count": "%s",\n' "$(getprop ro.boot.slot_count)"
printf '  "verifiedbootstate": "%s",\n' "$(getprop ro.boot.verifiedbootstate)"
printf '  "flash_locked": "%s",\n' "$(getprop ro.boot.flash.locked)"
printf '  "veritymode": "%s",\n' "$(getprop ro.boot.veritymode)"
printf '  "kernel": "%s",\n' "$(uname -r)"

section "by_name" "ls -l /dev/block/by-name"
section "proc_partitions" "cat /proc/partitions"
section "mapper" "ls -l /dev/block/mapper"
section "cmdline" "cat /proc/cmdline"
section "mountinfo" "cat /proc/self/mountinfo"
section "df" "df -h"
section "lpdump" "lpdump 2>/dev/null || lpdump /dev/block/by-name/super"
section "block_devices" "ls -l /dev/block"

printf '  "done": true\n'
printf '}\n'
