#!/bin/bash
# Apply the A1470 additions to the OpenWrt tree in the build volume. Idempotent.
# Run inside tc-openwrt-builder with the project's openwrt/ folder mounted at /project:
#   docker run --rm -v tc-openwrt-build:/build -v "<project>/openwrt:/project:ro" tc-openwrt-builder bash /project/apply_a1470.sh
set -euo pipefail
OW=/build/openwrt
T=$OW/target/linux/bcm53xx

# 1. device tree into the kernel tree overlay (copied into linux/arch/arm/boot/dts/broadcom)
# copy only when the content changed: a new timestamp makes OpenWrt re-extract and rebuild the whole kernel
cmp -s /project/dts/bcm53018-apple-a1470.dts $T/files/arch/arm/boot/dts/broadcom/bcm53018-apple-a1470.dts || \
  install -D -m 644 /project/dts/bcm53018-apple-a1470.dts \
  $T/files/arch/arm/boot/dts/broadcom/bcm53018-apple-a1470.dts
# Flash map: every partition read-only by default (RAM tests). A1470_FLASH_RW=1 (install and
# normal flash builds) makes only kernel, rootfs_data, airboot-trailer and system writable;
# cfe, nvram, board and apple-config stay read-only in every build (a1470-flash-partitions.dtsi).
fp=/tmp/a1470-flash-partitions.dtsi
if [ "${A1470_FLASH_RW:-0}" = 1 ]; then
  { echo '#define A1470_FLASH_RW'; cat /project/dts/a1470-flash-partitions.dtsi; } > $fp
  echo "FLASH_RW build: OpenWrt partitions writable, bootloader/NVRAM/board/apple-config read-only"
else
  cp /project/dts/a1470-flash-partitions.dtsi $fp
fi
cmp -s $fp $T/files/arch/arm/boot/dts/broadcom/a1470-flash-partitions.dtsi || \
  install -D -m 644 $fp $T/files/arch/arm/boot/dts/broadcom/a1470-flash-partitions.dtsi

# 2. device definition in the image Makefile (replace an older copy)
mk=$T/image/Makefile
sed -i '/^# --- Apple AirPort Time Capsule A1470/,/^# --- end A1470 ---/d' $mk
awk -v f=/project/device-a1470.mk '/^\$\(eval \$\(call BuildImage\)\)/{while((getline l<f)>0)print l; print ""} {print}' $mk > $mk.new && mv $mk.new $mk

# 2b. low-memory start stub used by Build/a1470-lowmem (path relative to image/)
install -m 644 /project/a1470-lowmem-stub.S $T/image/a1470-lowmem-stub.S

# 2c. kernel patches (build 10): bcma registers 32 GPIO lines on BCM53018, so the GPIO 23
#     LED-enable hog and the GPIO 22 reset button work (bench proof 2026-12-19).
#     Copy only when changed: a new patch makes OpenWrt rebuild the kernel.
for p in /project/patches/kernel/*.patch; do
  cmp -s "$p" $T/patches-6.12/$(basename "$p") || install -m 644 "$p" $T/patches-6.12/
done

# 3. kernel options not in the bcm53xx config: EMC1413 sensor driver built in
cfg=$T/config-6.12
grep -q '^CONFIG_SENSORS_EMC1403=y' $cfg || echo 'CONFIG_SENSORS_EMC1403=y' >> $cfg
# 3b. (build 10) lockup detectors: a CPU stuck in the kernel panics and the box reboots
#     (kernel.panic=10) instead of hanging; the buddy detector needs no NMI (ARM32 has none).
#     ATA_FORCE: libata's "force" option (NCQ off for the ASMedia controller, /etc/modules.conf)
for o in LOCKUP_DETECTOR SOFTLOCKUP_DETECTOR BOOTPARAM_SOFTLOCKUP_PANIC HARDLOCKUP_DETECTOR \
         HARDLOCKUP_DETECTOR_BUDDY BOOTPARAM_HARDLOCKUP_PANIC ATA_FORCE; do
  sed -i "/^CONFIG_$o=/d; /^# CONFIG_$o is not set$/d" $cfg
  echo "CONFIG_$o=y" >> $cfg
done

# 4. switch ports lan1-3 + wan for this board
nw=$T/base-files/etc/board.d/02_network
grep -q 'apple,a1470' $nw || sed -i 's/^\tphicomm,k3)$/\tapple,a1470 | \\\n\tphicomm,k3)/' $nw

# 5. A1470 files (scripts, services, defaults, LuCI page) into the build's files/ overlay.
#    The overlay is rebuilt from the project every time, so removed files do not linger.
rm -rf $OW/files
mkdir -p $OW/files
cp -a /project/files/. $OW/files/
find $OW/files -type f -exec chmod 644 {} +
find $OW/files -type d -exec chmod 755 {} +
for x in etc/init.d/* etc/uci-defaults/* etc/hotplug.d/*/* etc/udhcpc.user.d/* etc/rc.button/* usr/sbin/* etc/diag.sh; do
  for f in $OW/files/$x; do [ -f "$f" ] && chmod 755 "$f"; done
done
chmod 600 $OW/files/etc/crontabs/root
# DIAGNOSTIC builds only (A1470_DIAG=1): no disk auto-mount, disks read-only at hotplug
if [ "${A1470_DIAG:-0}" = 1 ]; then
  cp -a /project/files-diag/. $OW/files/
  echo "DIAG build: data disk not mounted, set read-only at hotplug"
fi
# Extra kernel boot arguments for diagnostic RAM tests, e.g. A1470_BOOTARGS_EXTRA=maxcpus=1
if [ -n "${A1470_BOOTARGS_EXTRA:-}" ]; then
  sed -i "s#rootfstype=squashfs\"#rootfstype=squashfs ${A1470_BOOTARGS_EXTRA}\"#" \
    $T/files/arch/arm/boot/dts/broadcom/bcm53018-apple-a1470.dts
  grep -n bootargs $T/files/arch/arm/boot/dts/broadcom/bcm53018-apple-a1470.dts
fi
# own SMART reader (smartmontools needs libstdc++, too big)
export STAGING_DIR=$OW/staging_dir
TCB=$(ls -d $OW/staging_dir/toolchain-arm_cortex-a9_*/bin | head -1)
$TCB/arm-openwrt-linux-muslgnueabi-gcc -Os -Wall -Wextra -o $OW/files/usr/sbin/a1470-smart /project/src/a1470-smart.c
$TCB/arm-openwrt-linux-muslgnueabi-strip $OW/files/usr/sbin/a1470-smart
chmod 755 $OW/files/usr/sbin/a1470-smart
# (Phase 2) own partition table writer for the disk wizard (no partition tool fits the image)
$TCB/arm-openwrt-linux-muslgnueabi-gcc -Os -Wall -Wextra -o $OW/files/usr/sbin/oc-gpt /project/src/oc-gpt.c
$TCB/arm-openwrt-linux-muslgnueabi-strip $OW/files/usr/sbin/oc-gpt
chmod 755 $OW/files/usr/sbin/oc-gpt
echo "files overlay: $(find $OW/files -type f | wc -l) files"

# 5a. CycloneDX SBOM next to the images (security scan)
grep -q '^CONFIG_JSON_CYCLONEDX_SBOM=y' $OW/.config || echo 'CONFIG_JSON_CYCLONEDX_SBOM=y' >> $OW/.config
# (build 10b) OpenWrt's own kernel switches override the target config: lockup detectors on,
# hung-task detection off (a disk spinning up is slow, not hung)
for o in KERNEL_SOFTLOCKUP_DETECTOR KERNEL_HARDLOCKUP_DETECTOR; do
  sed -i "/^CONFIG_$o=/d; /^# CONFIG_$o is not set$/d" $OW/.config; echo "CONFIG_$o=y" >> $OW/.config
done
sed -i '/^CONFIG_KERNEL_DETECT_HUNG_TASK=/d; /^# CONFIG_KERNEL_DETECT_HUNG_TASK is not set$/d' $OW/.config
echo '# CONFIG_KERNEL_DETECT_HUNG_TASK is not set' >> $OW/.config

# 5b. sysupgrade hooks for apple,a1470 in the target's platform.sh (idempotent)
PS=$T/base-files/lib/upgrade/platform.sh
grep -q 'apple,a1470' $PS || {
  sed -i 's/^platform_check_image() {$/platform_check_image() {\n\t[ "$(board_name)" = "apple,a1470" ] \&\& { a1470_check_image "$1"; return $?; }/' $PS
  sed -i 's/^platform_do_upgrade() {$/platform_do_upgrade() {\n\t[ "$(board_name)" = "apple,a1470" ] \&\& { a1470_do_upgrade "$1"; return $?; }/' $PS
}
grep -n 'apple,a1470' $PS

echo "applied:"; grep -n "apple_a1470\|bcm53018-apple" $mk | head -3; grep -n "a1470" $nw; tail -1 $cfg

# 7. Size (CFE loads at most 0xE00000 bytes): samba4-libs lists +libopenssl, but no Samba
#    binary links libcrypto/libssl (checked with readelf on build 4, 2026-12-18: only the
#    two OpenSSL libraries themselves reference each other). Drop the dependency (3.8 MB).
SMK=$OW/feeds/packages/net/samba4/Makefile
[ -f "$SMK" ] && sed -i '/^\t+libopenssl \\$/d' "$SMK" && ! grep -q '+libopenssl' "$SMK" && echo "samba4: libopenssl dependency removed"

# 6. (post-build) EMC1403/1413/1414 temperature driver: built as a module by the kernel
#    config but OpenWrt has no package for it, so copy the matching .ko into the image.
#    Run this script again after a kernel build, then `make` once more.
#    WARNING (2026-12-19, build 10f): when the kernel is rebuilt (device tree or kernel config
#    changed), this step finds no .ko and the image ships WITHOUT the board sensor driver. The build
#    command must check root-*/lib/modules/*/emc1403.ko after make and rerun this script + make.
KO=$(ls $OW/build_dir/target-*/linux-bcm53xx_generic/linux-*/drivers/hwmon/emc1403.ko 2>/dev/null | head -1 || true)
if [ -n "$KO" ]; then
  KV=$(basename "$(dirname "$(dirname "$(dirname "$KO")")")" | sed 's/^linux-//')
  install -D -m 644 "$KO" $OW/files/lib/modules/$KV/emc1403.ko
  install -D -m 644 /dev/stdin $OW/files/etc/modules.d/60-emc1403 <<<"emc1403"
  echo "emc1403.ko for $KV added to files/"
fi

# 8. Security: GnuTLS 3.8.10 (feed) has two critical CVEs fixed in 3.8.13 (scan of build 7,
#    docs/security_scan_b7.md). Bump to 3.8.14; tarball signature checked 2026-12-18 with
#    gnutls.org's release keyring (key A6AB53A01D237A94F9EEC4D0412748A40AFCC2FB, Good signature).
GMK=$OW/feeds/packages/libs/gnutls/Makefile
if [ -f "$GMK" ]; then
  sed -i 's/^PKG_VERSION:=3\.8\.10$/PKG_VERSION:=3.8.14/; s/^PKG_HASH:=db7fab7cce791e7727ebbef2334301c821d79a550ec55c9ef096b610b03eb6b7$/PKG_HASH:=7e2d258071f5db9620aa7ff34259331d004f7beafa3eb18560cfaf60acfbf02a/' "$GMK"
  # OpenWrt's 010-m4.patch (made for 3.8.10) has one hunk that no longer applies to
  # 3.8.14 (context moved). openwrt/patches/gnutls/010-m4.patch is the same 7 line changes
  # regenerated against 3.8.14 (checked: identical +/- lines, applies cleanly).
  install -m 644 /project/patches/gnutls/010-m4.patch $OW/feeds/packages/libs/gnutls/patches/010-m4.patch
  # GnuTLS 3.8.14 no longer bundles libtasn1 (configure: "unrecognized options:
  # --with-included-libtasn1"), so it links the system libtasn1: declare that dependency.
  sed -i '/^# CONFIG_GNUTLS_EXT_LIBTASN1 is not set$/d; /^CONFIG_GNUTLS_EXT_LIBTASN1=/d' $OW/.config
  echo 'CONFIG_GNUTLS_EXT_LIBTASN1=y' >> $OW/.config
  grep -E '^PKG_(VERSION|HASH)' "$GMK"
fi

# 9. Build only the A1470 (single-device profile). Switching the tree to the branch reset the
#    profile to "Generic" (all bcm53xx devices), which also drops our DEVICE_PACKAGES list.
sed -i '/^CONFIG_TARGET_bcm53xx_generic_Generic=y$/d; /^# CONFIG_TARGET_bcm53xx_generic_Generic is not set$/d; /^CONFIG_TARGET_MULTI_PROFILE=y$/d; /^CONFIG_TARGET_bcm53xx_generic_DEVICE_apple_a1470=/d' $OW/.config
echo 'CONFIG_TARGET_bcm53xx_generic_DEVICE_apple_a1470=y' >> $OW/.config

# 10. OpenSSL is not used by anything in the image (checked with readelf on build 8, 2026-12-18:
#     no binary links libssl/libcrypto). A stale CONFIG_PACKAGE_libopenssl=y from the tree
#     switch put it back (+1.3 MB, image over 14 MiB). Keep it off.
sed -i '/^CONFIG_PACKAGE_libopenssl=y$/d; /^# CONFIG_PACKAGE_libopenssl is not set$/d' $OW/.config
echo '# CONFIG_PACKAGE_libopenssl is not set' >> $OW/.config

# 11. Build 9 package removals : luci-proto-ppp (via
#     luci-ssl/luci-light, replaced by an explicit LuCI list in device-a1470.mk), kmod-nft-offload and kmod-nf-flow (routing offload; the
#     box is a switch member, not a router). firewall4 hard-depends on kmod-nft-offload: drop it.
sed -i 's/ +kmod-nft-offload//' $OW/package/network/config/firewall4/Makefile
for p in luci-ssl luci-light luci-proto-ppp kmod-nft-offload kmod-nf-flow; do
  sed -i "/^CONFIG_PACKAGE_$p=[ym]$/d; /^# CONFIG_PACKAGE_$p is not set$/d; /^CONFIG_DEFAULT_$p=y$/d" $OW/.config
  echo "# CONFIG_PACKAGE_$p is not set" >> $OW/.config
done
# ubi-utils stays: base-files and fstools select it whenever the target has NAND_SUPPORT
# (the whole bcm53xx family); removing it would mean changing the target's feature flags.

# 12. Build 9 additions. The tree's .config lists every package explicitly, so new device
#     packages must be switched on here too: USB 2.0 host, USB storage, FAT/exFAT for sticks.
for p in luci-base luci-mod-admin-full luci-theme-bootstrap luci-app-firewall luci-proto-ipv6 \
         luci-app-package-manager rpcd-mod-rrdns uhttpd uhttpd-mod-ubus libustream-mbedtls px5g-mbedtls \
         kmod-usb-core kmod-usb2 kmod-usb-ehci kmod-usb-ohci kmod-phy-bcm-ns-usb2 kmod-usb-storage \
         kmod-fs-vfat kmod-fs-exfat kmod-nls-base kmod-nls-cp437 kmod-nls-iso8859-1; do
  sed -i "/^CONFIG_PACKAGE_$p=[ym]$/d; /^# CONFIG_PACKAGE_$p is not set$/d" $OW/.config
  echo "CONFIG_PACKAGE_$p=y" >> $OW/.config
done

# 12b. Phase 2 (build 11a): USB formatting (mkfs.fat, mkfs.exfat); hd-idle replaced by oc-diskidle
for p in dosfstools exfat-mkfs; do
  sed -i "/^CONFIG_PACKAGE_$p=[ym]$/d; /^# CONFIG_PACKAGE_$p is not set$/d" $OW/.config
  echo "CONFIG_PACKAGE_$p=y" >> $OW/.config
done
for p in hd-idle luci-app-hd-idle; do
  sed -i "/^CONFIG_PACKAGE_$p=[ym]$/d; /^# CONFIG_PACKAGE_$p is not set$/d; /^CONFIG_DEFAULT_$p=y$/d" $OW/.config
  echo "# CONFIG_PACKAGE_$p is not set" >> $OW/.config
done

# 12c. Phase 3 (build 12a): busybox stat (Scans sorter: file size and time), rsync (second copy)
for o in CONFIG_BUSYBOX_CUSTOM CONFIG_BUSYBOX_CONFIG_STAT CONFIG_BUSYBOX_CONFIG_FEATURE_STAT_FORMAT CONFIG_PACKAGE_rsync; do
  sed -i "/^$o=[ym]$/d; /^# $o is not set$/d" $OW/.config
  echo "$o=y" >> $OW/.config
done

# 12d. Phase 3 (build 12b): two-factor sign-in. ucode digest module (SHA-1 for TOTP); the LuCI sign-in
#     asks oc-totp after the password is right and drops the new session when the code is wrong.
for o in CONFIG_PACKAGE_ucode-mod-digest CONFIG_PACKAGE_msmtp CONFIG_PACKAGE_ca-bundle; do
  sed -i "/^$o=[ym]$/d; /^# $o is not set$/d" $OW/.config; echo "$o=y" >> $OW/.config
done
DSP=$OW/feeds/luci/modules/luci-base/ucode/dispatcher.uc
if [ -f "$DSP" ] && ! grep -q oc-totp "$DSP"; then
  perl -0pi -e 's/(\tif \(type\(login\?\.ubus_rpc_session\) == .string.\) \{\n)/$1\t\t\/\/ OpenCapsule two-factor sign-in: a right password alone is not enough while it is switched on\n\t\tlet otp = ubus.call("oc-totp", "verify", { code: http.formvalue("luci_otp") ?? "" });\n\t\tif (otp?.required \&\& !otp?.ok) {\n\t\t\tubus.call("session", "destroy", { ubus_rpc_session: login.ubus_rpc_session });\n\t\t\topenlog("dispatcher.uc");\n\t\t\tsyslog(LOG_WARNING|LOG_AUTHPRIV, "luci: wrong or missing sign-in code for %s from %s", urlencode(user || "?"), http.getenv("REMOTE_ADDR") || "?");\n\t\t\treturn null;\n\t\t}\n/' "$DSP"
  grep -q oc-totp "$DSP" || { echo "ERROR: dispatcher two-factor hook not applied"; exit 1; }
fi

# 13. First-setup gate: "every admin page and API call except set admin password
#     is refused". Stock luci-base grants "luci getFeatures" to unauthenticated callers (it lists the
#     installed software). Remove that grant; signed-in sessions do not need it (they get "*"), and the
#     OpenCapsule sign-in page does not call it. Left for unauthenticated: session login/access
#     (unauthenticated.json) and oc-setup status/set_admin_password (oc-setup.json).
LBA=$OW/feeds/luci/modules/luci-base/root/usr/share/rpcd/acl.d/luci-base.json
if [ -f "$LBA" ] && grep -q '"unauthenticated"' "$LBA"; then
  perl -0pi -e 's/\t"unauthenticated": \{.*?\n\t\},\n\n//s' "$LBA"
  grep -q '"unauthenticated"' "$LBA" && { echo "ERROR: luci-base unauthenticated grant not removed"; exit 1; }
  echo "luci-base: unauthenticated getFeatures grant removed"
fi

# 14. Stock "Flash new firmware" page: Advanced mode only, "I understand the risks"
#     tick box, no "Force upgrade" (the image must pass sysupgrade --test = lib/upgrade/a1470.sh).
FJS=$OW/feeds/luci/modules/luci-mod-system/htdocs/luci-static/resources/view/system/flash.js
[ -f "$FJS" ] && { python3 "$(dirname "$0")/oc_flash_page.py" "$FJS" || { echo "ERROR: flash page patch failed"; exit 1; }; }
