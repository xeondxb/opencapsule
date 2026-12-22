# Firmware update for the Apple AirPort Time Capsule A1470 (OpenCapsule).
# Sourced by sysupgrade; called from platform.sh for board apple,a1470.
#
# sysupgrade.tar (OpenWrt sysupgrade-tar):
#   sysupgrade-apple_a1470/kernel = [stub + zImage + DTB, 0xFF to a 64 KiB boundary]
#                                   + [64 KiB: last sector of CFE bank 1, adler32/len at 0xFFE0]
#   sysupgrade-apple_a1470/root   = squashfs (bank 2)
# Flash (docs/stage4_build.md section 9): kernel = bank1 +0..4 MiB, airboot-trailer = last
# sector of bank 1, system = bank 2 (squashfs), rootfs_data = settings. cfe/nvram/board are read-only.
#
# Order makes an interrupted update safe: the trailer is erased first (CFE then refuses
# bank 1), and written last. If anything fails, the CFE netboot rescue still works.

a1470_tar_member() { # $1 tar, $2 name
	tar tf "$1" 2>/dev/null | grep -m1 "^sysupgrade-[^/]*/$2\$"
}

a1470_check_image() {
	local k r ksize rsize
	k=$(a1470_tar_member "$1" kernel) || { echo "a1470: no kernel in image"; return 1; }
	r=$(a1470_tar_member "$1" root) || { echo "a1470: no root in image"; return 1; }
	ksize=$(tar xf "$1" "$k" -O | wc -c)
	rsize=$(tar xf "$1" "$r" -O | wc -c)
	[ $((ksize % 65536)) -eq 0 ] && [ "$ksize" -ge 131072 ] && [ "$ksize" -le $((0x400000 + 65536)) ] || {
		echo "a1470: kernel size $ksize not valid"; return 1; }
	[ "$rsize" -gt 0 ] && [ "$rsize" -le $((0xDF0000)) ] || { echo "a1470: root size $rsize too big"; return 1; }
	[ "$(tar xf "$1" "$r" -O | dd bs=4 count=1 2>/dev/null)" = "hsqs" ] || { echo "a1470: root is not squashfs"; return 1; }
	# The new kernel's device tree must reserve RAM 0x0000-0x7FFF (PCIe BAR0 window onto
	# chip registers, docs/stage4_apple_hw_facts.md section 11). Refuse it otherwise.
	tar xf "$1" "$k" -O > /tmp/a1470_chk.bin
	/usr/sbin/a1470-memcheck /tmp/a1470_chk.bin || { rm -f /tmp/a1470_chk.bin; echo "a1470: image lacks the low-memory reservation, refused"; return 1; }
	rm -f /tmp/a1470_chk.bin
	a1470_check_signature "$1" || return 1
	return 0
}

# Signed updates (Phase 3 item 5, from build 12b): an image must carry a usign signature (fwtool trailer)
# made with an OpenCapsule release key (public keys in /etc/opencapsule/keys). Unsigned images only after
# the owner ticked "allow an image not signed by OpenCapsule" (flag in /tmp, gone after a restart) or for
# the box's own saved previous version (way back).
a1470_check_signature() {
	local keys=/etc/opencapsule/keys sig=/tmp/a1470_sig rc
	[ -d $keys ] || return 0                     # builds before 12b have no keys: nothing to check
	rm -f $sig
	if fwtool -q -s $sig "$1" 2>/dev/null && [ -s $sig ]; then
		fwtool -q -T -s /dev/null "$1" > /tmp/a1470_signed.bin 2>/dev/null
		usign -V -q -m /tmp/a1470_signed.bin -x $sig -P $keys; rc=$?
		rm -f /tmp/a1470_signed.bin $sig
		[ $rc = 0 ] && { echo "a1470: signed by OpenCapsule"; return 0; }
		echo "a1470: the signature does not match an OpenCapsule key: refused"; return 1
	fi
	# a signature trailer that fwtool cannot read (last 16 bytes: magic "FWx0", crc, type 0 = signature;
	# type 1 is the metadata every image has) means the image was changed or damaged after signing:
	# refused even when unsigned images are allowed
	if [ "$(tail -c 16 "$1" 2>/dev/null | head -c 4)" = "FWx0" ] && \
	   [ "$(tail -c 8 "$1" 2>/dev/null | head -c 1 | hexdump -e '1/1 "%u"')" = 0 ]; then
		echo "a1470: the image is damaged or was changed after it was signed: refused"; return 1
	fi
	[ -f /tmp/oc-allow-unsigned ] && { echo "a1470: not signed, allowed by the owner"; return 0; }
	echo "a1470: this image is not signed by OpenCapsule: refused (allow it on the Firmware page first)"
	return 1
}

a1470_do_upgrade() {
	local k r ksize
	k=$(a1470_tar_member "$1" kernel)
	r=$(a1470_tar_member "$1" root)
	tar xf "$1" "$k" -O > /tmp/a1470_k.bin || return 1
	ksize=$(wc -c < /tmp/a1470_k.bin)
	dd if=/tmp/a1470_k.bin of=/tmp/a1470_kernel.bin bs=65536 count=$(( (ksize - 65536) / 65536 )) 2>/dev/null
	dd if=/tmp/a1470_k.bin of=/tmp/a1470_trailer.bin bs=65536 skip=$(( (ksize - 65536) / 65536 )) count=1 2>/dev/null
	rm -f /tmp/a1470_k.bin

	v "a1470: invalidating bank 1 (trailer)"
	mtd erase airboot-trailer || return 1
	v "a1470: writing root filesystem (bank 2)"
	tar xf "$1" "$r" -O | mtd write - system || return 1
	v "a1470: writing kernel (bank 1)"
	mtd write /tmp/a1470_kernel.bin kernel || return 1
	v "a1470: writing trailer (bank 1 valid again)"
	mtd write /tmp/a1470_trailer.bin airboot-trailer || return 1
	v "a1470: clearing settings partition"
	mtd erase rootfs_data || return 1
	# stage2 runs under procd with only UPGRADE_BACKUP set (the settings archive when "keep settings" was
	# chosen); SAVE_CONFIG exists only in the sysupgrade command itself. Testing SAVE_CONFIG here dropped
	# the settings on every update (found 2026-12-20, web install 10f -> 11a). Same test as OpenWrt's
	# default_do_upgrade.
	if [ -n "$UPGRADE_BACKUP" ] && [ -f "$UPGRADE_BACKUP" ]; then
		v "a1470: keeping settings"
		mtd jffs2write "$UPGRADE_BACKUP" rootfs_data || return 1
	fi
	return 0
}
