# Building the OpenCapsule firmware

OpenCapsule publishes **no ready-made images**. You build the firmware yourself from this repository and
OpenWrt's public source, then install it by hand (`FLASHING.md`).

> No warranty: you build and use this firmware at your own risk. A wrong image can make the box unusable
> until it is started from the network again.

## What you build

| File | What it is | Used for |
|---|---|---|
| `opencapsule-a1470-initramfs.bin` | the whole system in one file, runs from RAM only | network boot: testing, install, recovery |
| `opencapsule-a1470-sysupgrade.tar` | the image that is written to the flash | the install (`sysupgrade`) and later updates |

**Size limit:** the bootloader loads at most **14 MiB** (0xE00000 bytes) for the kernel part. The build
removes unused packages to stay below it; if you add packages, check the size (step 8).

## 1. What you need

New to this? [The getting-started guide](GETTING_STARTED.md) explains the words and sets up the PC step by step
(WSL 2, Docker, Git, getting the project). All commands on this page are typed in a Linux terminal (on Windows:
the Ubuntu window), in the project folder.

- A Linux PC, or Windows 10/11 with **WSL 2**, and **Docker**.
- About **8 GB RAM** for Docker, **60 GB** free disk space and a few hours for the first build (later builds
  take minutes to an hour).
- An internet connection (OpenWrt source and packages are downloaded).

## 2. The versions we build on

| Tree | Branch | Commit |
|---|---|---|
| OpenWrt | `openwrt-25.12` | `6f0284357a3d4e0ae8eb71aeb0dcd9e362ed66ef` (kernel 6.12.122) |
| feed packages | | `e3f8990d8a89b99b74ec5e2d02b7c4ea7cf6a9bd` |
| feed luci | | `4574ce50db23612dffab7edd4ea2c3ac4bdc72c6` |
| feed routing | | `bfe1c696846e6c5bf69df97d155f639879cf9729` |
| feed telephony | | `c58ec5a6703966dcccb53d0919698c8aba3a9ef5` |
| feed video | | `094bf58da6682f895255a35a84349a79dab4bf95` |

On top of these, the build recipe updates **GnuTLS to 3.8.14** (security fixes; checked by SHA-256 in
`firmware/build/apply_a1470.sh`, step 8).

## 3. The build container

From the repository folder:

```
docker build -t tc-openwrt-builder firmware/build
docker volume create tc-openwrt-build
docker run --rm -v tc-openwrt-build:/build -u 0 tc-openwrt-builder chown builder:builder /build
```

The container is Ubuntu 24.04 with OpenWrt's build requirements (see `firmware/build/Dockerfile`).
OpenWrt refuses to build as root, so the container works as the user `builder`.

## 4. OpenWrt source at the pinned commits

Open a shell in the container:

```
docker run --rm -it -v tc-openwrt-build:/build -v "$PWD/firmware:/project:ro" tc-openwrt-builder bash
```

Inside it:

```
cd /build
git clone --branch openwrt-25.12 https://git.openwrt.org/openwrt/openwrt.git openwrt
cd openwrt
git checkout 6f0284357a3d4e0ae8eb71aeb0dcd9e362ed66ef
```

Pin the package feeds to the commits from step 2. OpenWrt's `feeds.conf.default` ends each address with the
branch (`;openwrt-25.12`); the pinned file uses `^commit` in its place. Copy this whole block; it writes the file:

```
cat > feeds.conf <<'EOF'
src-git packages https://git.openwrt.org/feed/packages.git^e3f8990d8a89b99b74ec5e2d02b7c4ea7cf6a9bd
src-git luci https://git.openwrt.org/project/luci.git^4574ce50db23612dffab7edd4ea2c3ac4bdc72c6
src-git routing https://git.openwrt.org/feed/routing.git^bfe1c696846e6c5bf69df97d155f639879cf9729
src-git telephony https://git.openwrt.org/feed/telephony.git^c58ec5a6703966dcccb53d0919698c8aba3a9ef5
src-git video https://github.com/openwrt/video.git^094bf58da6682f895255a35a84349a79dab4bf95
EOF
```

Then:

```
./scripts/feeds update -a
./scripts/feeds install -a
```

## 5. Base configuration and toolchain

Still inside the container, in `/build/openwrt`:

```
cat > .config <<'EOF'
CONFIG_TARGET_bcm53xx=y
CONFIG_TARGET_bcm53xx_generic=y
CONFIG_TARGET_ROOTFS_INITRAMFS=y
EOF
make defconfig
make -j$(nproc) tools/install toolchain/install
```

The recipe in step 7 compiles two small programs (`firmware/src/`) with this toolchain, so it must exist first.

## 6. Your own signing key

The box only installs firmware updates that carry a valid signature. OpenCapsule's release key is private, so
**you make your own key**. Your box then accepts only images that you signed.

Inside the container (OpenWrt's host tools are built in step 5):

```
export PATH=/build/openwrt/staging_dir/host/bin:$PATH
mkdir -p /build/keys && cd /build/keys
usign -G -s my-release.key -p my-release.pub -c "my OpenCapsule key"
usign -F -p my-release.pub          # prints the key's fingerprint, e.g. 1a2b3c4d5e6f7a8b
```

Put the **public** key into the firmware files under its fingerprint as the file name, **on your PC** in the
repository (the `/project` mount is read-only):

```
firmware/files/etc/opencapsule/keys/<fingerprint>      <- contents of my-release.pub
```

Type `exit` to leave the container. Then, back in the project folder, these commands do it for you. The third
one also saves a copy of the private key in your Linux home folder:

```
FP=$(docker run --rm -v tc-openwrt-build:/build tc-openwrt-builder /build/openwrt/staging_dir/host/bin/usign -F -p /build/keys/my-release.pub)
docker run --rm -v tc-openwrt-build:/build tc-openwrt-builder cat /build/keys/my-release.pub > firmware/files/etc/opencapsule/keys/$FP
docker run --rm -v tc-openwrt-build:/build tc-openwrt-builder cat /build/keys/my-release.key > ~/my-release.key
chmod 600 ~/my-release.key
ls firmware/files/etc/opencapsule/keys/
```

`ls` must show `README` and one file named like `1a2b3c4d5e6f7a8b`. The project's `.gitignore` keeps keys out
of git. Copy `~/my-release.key` to a USB stick as well.

Keep `my-release.key` (the private key) safe and **never** put it into the repository or an image. Without it
you cannot sign updates for your box.

## 7. Build

Start the build with the recipe (from the project folder, outside the container):

```
mkdir -p out && chmod 777 out
docker run --rm -v tc-openwrt-build:/build -v "$PWD/firmware:/project:ro" -v "$PWD/out:/out" \
    -e A1470_FLASH_RW=1 tc-openwrt-builder bash /project/build/build_in_docker.sh
```

- `A1470_FLASH_RW=1` makes the **OpenWrt** flash areas writable (kernel, settings, boot trailer, system).
  The bootloader, NVRAM, board data and the original settings area stay **read-only in every build**
  (`firmware/dts/a1470-flash-partitions.dtsi`).
- Without `A1470_FLASH_RW=1` every flash area is read-only: a safe image for testing from RAM.

What the recipe does (`firmware/build/apply_a1470.sh`, read it before you build):

1. adds the A1470 device tree, including the **32 KiB memory reservation** (`/memreserve/ 0x00000000
   0x00008000` in `firmware/dts/bcm53018-apple-a1470.dts`): the first 32 KiB of RAM are not used,
   because a hardware fault corrupts that area;
2. adds the image definition (`firmware/device-a1470.mk`) with the low-memory start stub
   (`firmware/a1470-lowmem-stub.S`) and the boot trailer the bootloader checks;
3. adds the kernel patch (32 GPIO lines, so the light and the reset button work) and kernel options
   (temperature sensor driver, lockup detectors, SATA NCQ switch);
4. copies the box's files (`firmware/files/`: web admin, services, settings) and compiles the two small
   programs (`a1470-smart`, `oc-gpt`);
5. sets the package list (drops unused packages to stay under 14 MiB), the sysupgrade hooks, the
   two-factor sign-in hook, the first-setup gate and the flash page with its risk tick box.

After `make`, `build_in_docker.sh` checks the result and fails the build if something is missing. Every
line must say `yes` / `removed` / `closed`, and the last line must be `make rc=0`, for example:

```
CHECK emc1403.ko in image: yes
CHECK luci-base unauthenticated grant: removed
CHECK signed updates (release key, check): yes
CHECK no Apple product names: yes
make rc=0
```

The images are written to `out/`. (The container works as its own user, so `chmod 777 out` lets it write
there. The files it makes belong to that user: to delete them later, use `sudo rm`.)

## 8. Check the images

```
ls -l out/opencapsule-a1470-initramfs.bin out/opencapsule-a1470-sysupgrade.tar
sha256sum out/opencapsule-a1470-*
```

- The initramfs file must be **smaller than 14 MiB** (14,680,064 bytes).
- Write the SHA-256 values down: `FLASHING.md` compares them on the box before anything is written.

## 9. Sign the flash image

Inside the container (`docker run --rm -it -v tc-openwrt-build:/build -v "$PWD/out:/out" tc-openwrt-builder bash`):

```
export PATH=/build/openwrt/staging_dir/host/bin:$PATH
cd /out
cp opencapsule-a1470-sysupgrade.tar opencapsule-a1470-sysupgrade.tar.unsigned
usign -S -m opencapsule-a1470-sysupgrade.tar -s /build/keys/my-release.key -x image.sig
fwtool -S image.sig opencapsule-a1470-sysupgrade.tar
rm image.sig
sha256sum opencapsule-a1470-sysupgrade.tar
```

The signed file is the one you install. On the box, `sysupgrade -T` checks the signature against the public
key you built in (step 6) and refuses images signed with any other key.

## 10. When the build fails

| Message | What to do |
|---|---|
| `CHECK emc1403.ko in image: NO` | the kernel was rebuilt and the sensor driver was copied too early; the recipe retries once by itself. Run the build command again |
| `CHECK signed updates ...: NO` | no public key in `firmware/files/etc/opencapsule/keys/` (step 6) |
| `CHECK no Apple product names: FOUND SOME` | a changed file shows a product name to users; change the text |
| size over 14 MiB | remove packages you added; the bootloader cannot load a larger kernel part |
| `arm-openwrt-linux-muslgnueabi-gcc: not found` | the toolchain is missing: step 5 |

These steps are the recipe our own images are built with. A fresh build from an empty volume, following
this page exactly, has not yet been repeated end to end; if a step does not work for you, the recipe files
in `firmware/build/` are the reference.
