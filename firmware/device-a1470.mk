# --- Apple AirPort Time Capsule A1470 (added by timecapsule/openwrt/apply_a1470.sh) ---
# Goal 1: initramfs kernel the Apple CFE loads over TFTP with
#   boot -tftp -raw -addr=0x8C000000 -max=0xE00000 <server>:<file>
# Form: plain zImage + appended DTB (initramfs built in). No header, no lzma, no TRX:
# the CFE raw loader starts the file at its first byte (docs/stage4_build.md section 3).
# Low-memory stub (openwrt/a1470-lowmem-stub.S, copied next to this Makefile by
# apply_a1470.sh): CFE starts the file at 0x8C000000; the stub moves the zImage to
# 0x02000000 so Linux uses both RAM banks. The stub copies 0xDFFF00 bytes; the whole
# file (stub + zImage) must fit CFE's -max=0xE00000 (checked here).
define Build/a1470-lowmem
	$(TARGET_CC) -nostdlib -c -o $@.stub.o ./a1470-lowmem-stub.S
	$(TARGET_CROSS)objcopy -O binary -j .text $@.stub.o $@.stub
	[ $$(stat -c%s $@.stub) -le 256 ] && [ $$(stat -c%s $@) -le 14679808 ]
	cat $@.stub $@ > $@.new
	mv $@.new $@
	rm -f $@.stub $@.stub.o
endef

# Flash kernel artifact: [image, 0xFF to 64 KiB] + [last sector of CFE bank 1 with the
# airboot trailer: big-endian adler32(image) and len(image) at sector offset 0xFFE0].
# The image must fit the 4 MiB "kernel" partition. See lib/upgrade/a1470.sh.
define Build/a1470-airboot
	python3 -c 'import sys,zlib,struct; f=sys.argv[1]; d=open(f,"rb").read(); \
		assert 0 < len(d) <= 0x400000, "kernel too big for the 4 MiB partition"; \
		t=bytearray(b"\xff"*65536); t[0xFFE0:0xFFE8]=struct.pack(">II", zlib.adler32(d) & 0xffffffff, len(d)); \
		open(f,"wb").write(d + b"\xff"*((-len(d)) % 65536) + bytes(t))' $@
endef

define Device/apple_a1470
  DEVICE_VENDOR := OpenCapsule
  DEVICE_MODEL := A1470
  DEVICE_DTS := bcm53018-apple-a1470
  DEVICE_PACKAGES := kmod-ata-ahci kmod-hwmon-pwmfan kmod-i2c-core \
	i2c-tools block-mount kmod-fs-ext4 e2fsprogs hdparm kmod-hwmon-drivetemp \
	luci-base luci-mod-admin-full luci-theme-bootstrap luci-app-firewall luci-proto-ipv6 \
	luci-app-package-manager rpcd-mod-rrdns uhttpd uhttpd-mod-ubus libustream-mbedtls px5g-mbedtls \
	samba4-server luci-app-samba4 avahi-dbus-daemon dosfstools exfat-mkfs \
	kmod-usb2 kmod-usb-ohci kmod-phy-bcm-ns-usb2 kmod-usb-storage \
	kmod-fs-vfat kmod-fs-exfat kmod-nls-cp437 kmod-nls-iso8859-1 \
	-nvram -osafeloader -oseama -otrx \
	-ppp -ppp-mod-pppoe -kmod-ppp -kmod-pppoe -kmod-pppox -luci-proto-ppp \
	-luci-ssl -luci-light -kmod-nft-offload -kmod-nf-flow \
	-odhcp6c -odhcpd-ipv6only
  KERNEL := kernel-bin | append-dtb | a1470-lowmem | a1470-airboot
  KERNEL_INITRAMFS := kernel-bin | append-dtb | a1470-lowmem
  KERNEL_INITRAMFS_SUFFIX := .bin
  IMAGES := sysupgrade.tar
  IMAGE/sysupgrade.tar := sysupgrade-tar | append-metadata
endef
TARGET_DEVICES += apple_a1470
# --- end A1470 ---
