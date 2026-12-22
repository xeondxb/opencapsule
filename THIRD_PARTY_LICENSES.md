# Third-party licenses

The OpenCapsule firmware image is built from OpenWrt and contains many programs written by
other people. Each keeps its own license. This list is taken from the image's software bill of
materials (CycloneDX SBOM, made by the OpenWrt build: `*.bom.cdx.json` next to each image) for
build 10f; the SBOM is the complete, exact list per package and version.

| License | Main components in the image |
|---|---|
| GPL-2.0 (only / or later) | OpenWrt base system, Linux kernel and its modules, BusyBox, dnsmasq, e2fsprogs, fstools, procd, netifd, nftables, mtd, apk, ubox, logd, lsblk, i2c-tools, mbedtls (dual-licensed) |
| GPL-3.0 | Samba 4 (file sharing, Time Machine), wsdd2 (Windows discovery), readline |
| LGPL-2.1 | uci, ubus, avahi (Bonjour), util-linux libraries (libblkid, libmount), GnuTLS, libtasn1, libnl-tiny, px5g, libmnl |
| ISC | uhttpd (web server), rpcd, ucode, firewall4, libubox, uclient, ustream, usign, jsonfilter |
| Apache-2.0 | LuCI (web admin framework and the bootstrap theme the OpenCapsule theme is based on), rpcd parts |
| MIT | Dropbear (SSH), Jansson, json-c, expat, ncurses, popt, LuCI parts |
| BSD-2-Clause / BSD-3-Clause | hdparm, libtirpc, libuuid, urngd |
| GCC runtime exception (GPL-3.0 with exception) | musl C library support libraries (libgcc, libatomic) |
| AFL-2.1 / GPL-2.0 | D-Bus |
| MPL-2.0 | CA certificate bundle |
| Zlib | zlib |

Full license texts: the GPL-2.0 is in `LICENSE`; OpenWrt ships the other texts in its source tree
(`LICENSES/`) and each package's source carries its own. The source code for every GPL program in
the image is the OpenWrt source at the version used for the build, plus the changes in this
repository (`openwrt/`).

OpenCapsule does not contain or distribute any Apple firmware or other Apple material.
