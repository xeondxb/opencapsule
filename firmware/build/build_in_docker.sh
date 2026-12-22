#!/bin/bash
# Build the A1470 images inside the tc-openwrt-builder container (OpenCapsule).
#   docker run --rm -v tc-openwrt-build:/build -v <repo>/firmware:/project:ro -v <out dir>:/out \
#       [-e A1470_FLASH_RW=1] tc-openwrt-builder bash /project/build/build_in_docker.sh
# After make it checks the image's root file system and fails the build if a check fails:
#  - emc1403.ko (board sensor driver) present: apply step 6 copies it from the built kernel, so after a
#    kernel rebuild it is missing on the first pass (build 10f, 2026-12-19): apply + make run once more;
#  - luci-base no longer grants anything to unauthenticated callers (first-setup gate, step 13);
#  - the flash page has the "I understand the risks" tick box (step 14).
set -u
OW=/build/openwrt
bash /project/build/apply_a1470.sh || exit 1
cd $OW || exit 1
make defconfig && make -j3; rc=$?
root() { ls -d build_dir/target-*/root-bcm53xx | head -n 1; }
emc() { ls $(root)/lib/modules/*/emc1403.ko >/dev/null 2>&1; }
if [ $rc = 0 ] && ! emc; then
	echo "emc1403.ko missing from the image: apply again and make once more"
	bash /project/build/apply_a1470.sh && make -j3; rc=$?
fi
R=$(root)
if emc; then echo "CHECK emc1403.ko in image: yes"; else echo "CHECK emc1403.ko in image: NO"; rc=1; fi
if grep -q '"unauthenticated"' $R/usr/share/rpcd/acl.d/luci-base.json; then
	echo "CHECK luci-base unauthenticated grant: STILL THERE"; rc=1
else echo "CHECK luci-base unauthenticated grant: removed"; fi
# Phase 2 (build 11a): disk wizard tools in, hd-idle out
for f in usr/sbin/oc-gpt usr/sbin/mkfs.fat usr/sbin/mkfs.exfat usr/sbin/oc-disk usr/sbin/oc-diskidle; do
	if [ -x $R/$f ]; then echo "CHECK $f: yes"; else echo "CHECK $f: MISSING"; rc=1; fi
done
if [ -e $R/usr/bin/hd-idle ] || [ -e $R/usr/sbin/hd-idle ]; then echo "CHECK hd-idle removed: NO"; rc=1; else echo "CHECK hd-idle removed: yes"; fi
# Phase 3 (build 12a): graphs, Scans folder, rsync, busybox stat; keep-settings fix; disclaimer
for f in usr/sbin/oc-stats usr/sbin/oc-scans usr/bin/rsync; do
	if [ -x $R/$f ]; then echo "CHECK $f: yes"; else echo "CHECK $f: MISSING"; rc=1; fi
done
if [ -e $R/bin/stat ] || [ -e $R/usr/bin/stat ]; then echo "CHECK busybox stat: yes"; else echo "CHECK busybox stat: MISSING"; rc=1; fi
if grep -q 'n "$UPGRADE_BACKUP"' $R/lib/upgrade/a1470.sh; then echo "CHECK keep-settings fix: yes"; else echo "CHECK keep-settings fix: NO"; rc=1; fi
if grep -q 'NO WARRANTY' $R/www/luci-static/resources/view/system/flash.js && grep -q oc-accept $R/usr/share/ucode/luci/template/themes/opencapsule/sysauth.ut; then
	echo "CHECK full disclaimer (flash dialog, first setup): yes"
else echo "CHECK full disclaimer (flash dialog, first setup): NO"; rc=1; fi
# Phase 3 (build 12b): two-factor hook in the sign-in, no unauthenticated password login over /ubus
if grep -q oc-totp $R/usr/share/ucode/luci/dispatcher.uc && [ -e $R/usr/lib/ucode/digest.so ]; then echo "CHECK two-factor sign-in hook: yes"; else echo "CHECK two-factor sign-in hook: NO"; rc=1; fi
if grep -q '"login"' $R/usr/share/rpcd/acl.d/unauthenticated.json; then echo "CHECK /ubus password login without session: STILL OPEN"; rc=1; else echo "CHECK /ubus password login without session: closed"; fi
if ls $R/etc/opencapsule/keys/* >/dev/null 2>&1 && grep -q a1470_check_signature $R/lib/upgrade/a1470.sh; then echo "CHECK signed updates (release key, check): yes"; else echo "CHECK signed updates (release key, check): NO"; rc=1; fi
if [ -f $R/www/luci-static/resources/oc-qr.js ] && grep -q "oc-qr" $R/www/luci-static/resources/view/oc/signin.js && grep -q "oc-2fa-hint" $R/www/luci-static/resources/view/oc/overview.js; then echo "CHECK two-factor QR code + Overview suggestion: yes"; else echo "CHECK two-factor QR code + Overview suggestion: NO"; rc=1; fi
if grep -q "write list" $R/usr/sbin/oc-scans && grep -q "oc-notice-box" $R/usr/share/ucode/luci/template/themes/opencapsule/sysauth.ut && grep -q "oc-group-btn" $R/www/luci-static/resources/menu-opencapsule.js; then echo "CHECK Scans write list + sign-in notice + grouped menu: yes"; else echo "CHECK Scans write list + sign-in notice + grouped menu: NO"; rc=1; fi
if grep -q "oc-pcs" $R/www/luci-static/resources/view/a1470/backups.js && grep -q "model_name" $R/usr/sbin/a1470-tmscan && grep -q "oc-wifi-full" $R/usr/share/ucode/luci/template/themes/opencapsule/sysauth.ut; then echo "CHECK Backups cards + full Wi-Fi line: yes"; else echo "CHECK Backups cards + full Wi-Fi line: NO"; rc=1; fi
for f in usr/sbin/oc-copy usr/sbin/oc-firmware usr/sbin/oc-mail usr/bin/msmtp usr/sbin/oc-timezone; do if [ -x $R/$f ]; then echo "CHECK $f: yes"; else echo "CHECK $f: MISSING"; rc=1; fi; done
if grep -q oc-risk $R/www/luci-static/resources/view/system/flash.js; then
	echo "CHECK flash page tick box: yes"
else echo "CHECK flash page tick box: NO"; rc=1; fi
# no Apple product names in the product
# exempt: the legal lines ("not affiliated with or endorsed by Apple", "… are trademarks
# of Apple Inc., used only to describe compatible hardware") and internal ids (apple,a1470, apple_a1470)
# only the exact legal phrases are removed before the search (not whole lines), so a product name on the
# same line as a legal phrase is still found (11a: the flash dialog text was missed that way)
if grep -rhiE "time ?capsule|airport" $R/www $R/etc/config $R/etc/samba $R/usr/share/ucode/luci/template/themes $R/usr/share/rpcd 2>/dev/null | \
     sed -E 's/AirPort and Time Capsule are trademarks of Apple Inc\.?//g; s/timecapsule(-ram-test| project)//g' | \
     grep -iE "time ?capsule|airport" | head -5 | sed 's/^/  name found: /' | grep . || \
   grep -qi "TimeCapsule8" $R/etc/samba/smb.conf.template; then echo "CHECK no Apple product names: FOUND SOME"; rc=1
else echo "CHECK no Apple product names: yes"; fi
echo "make rc=$rc"
cp bin/targets/bcm53xx/generic/*apple_a1470* /out/ && \
  cp bin/targets/bcm53xx/generic/openwrt-bcm53xx-generic-apple_a1470-squashfs.sysupgrade.tar /out/opencapsule-a1470-sysupgrade.tar && \
  cp bin/targets/bcm53xx/generic/openwrt-bcm53xx-generic-apple_a1470-initramfs.bin /out/opencapsule-a1470-initramfs.bin && cp build_dir/target-arm_cortex-a9_musl_eabi/linux-bcm53xx_generic/linux-*/.config /out/kernel.config
exit $rc
