# OpenCapsule

Created by Muhammad Amir. Project page: [opensource.amir.ws/opencapsule](https://opensource.amir.ws/opencapsule)

OpenCapsule turns the tall A1470 tower backup box into an open, wired network backup disk for Macs
(Time Machine) and Windows PCs. It replaces the box's original firmware with OpenWrt and adds a simple
web admin, backup users with space limits, disk health checks and a Windows backup app.

> **Disclaimer.** OpenCapsule is an independent, educational hobby project. It is not affiliated with or
> endorsed by Apple. There is NO WARRANTY and NO GUARANTEE of any kind; you use it entirely at your own risk.
> Installing it can permanently damage your device and void any warranty. Installing erases the box's
> internal disk. OpenCapsule does not guarantee that your backups work, are complete or can be restored:
> checking your backups and keeping other copies of important data is your responsibility. Always keep your
> own backup of the original firmware and of your data. AirPort and Time Capsule are trademarks of Apple Inc.,
> used only to describe compatible hardware.
>
> Modifying your device may void any remaining warranty and can make it unusable. You are responsible for
> following the laws of your country. This project is provided for education and personal use, as is, with no
> warranty of any kind.

- **Wi-Fi is not supported.** Connect the box to your router with a network cable.
- **Tested hardware:** only the A1470 tower model (802.11ac), board 820-3403-C. Other models use different
  hardware; this firmware does not work on them.
- **No ready-made images.** You build the firmware yourself (`docs/BUILD.md`) and install it by hand
  (`docs/FLASHING.md`).
- **Nothing of Apple's is included.** No Apple firmware, files or text are distributed here.

## Responsible use

### Tools notice
**Use only on a device you own.** These tools talk to your own box using its own admin password, through settings the device already provides. They do not crack, bypass or remove any lock, encryption or copy protection, and they contain no code or firmware from the original manufacturer. They change settings on your device. Use them only if you understand the risk, and only on hardware you own or are allowed to modify.

### Interoperability
OpenCapsule exists so owners can keep using hardware they already own after official support ended. The protocol client was written independently from publicly available documentation of the protocol; no original code was copied. No original firmware is included or distributed. You must back up your own device's firmware yourself before changing anything.

### Trademarks
OpenCapsule is an independent hobby project. It is not affiliated with, endorsed by or supported by Apple Inc. "AirPort", "Time Capsule", "Time Machine", "Mac" and "macOS" are trademarks of Apple Inc., used here only to describe compatibility.

### Contact for concerns
If you believe anything here infringes your rights, please contact me through the GitHub repository and I will review it promptly.

## What you get

| On the box (firmware) | On your computers |
|---|---|
| Time Machine backups over the network for Macs | **Mac:** the built-in Time Machine, nothing to install |
| A share per backup user, each with an optional space limit | **Windows:** the OpenCapsule Backup app, source code in `windows/` (hourly folder backups, encrypted, restore of single files or folders) |
| Web admin: overview, backups and users, disks and health, network, hardware (fan, light), time, certificate, firmware updates, logs | |
| Disk check after a power cut; the backup share stays closed until the disk is healthy | |
| Network boot kept as a way back, so the original firmware can be written back | |

## Folders

| Folder | What is in it |
|---|---|
| `firmware/` | The OpenWrt additions for the A1470: device tree (`dts/`), image recipe (`device-a1470.mk`), start-up stub, patches (`patches/`), the files placed on the box (`files/`: web admin, services, settings), two small C programs (`src/`), a diagnostic overlay (`files-diag/`) and the build recipe (`build/`) |
| `windows/` | Source code of the OpenCapsule Backup app for Windows (C#, .NET 8), the recovery program, and the build and installer scripts (`tools/`, `installer/`) |
| `tools/` | Three small Python tools for the install, no extra packages: `acp_tool.py` (switches on the login on the original firmware), `nvram_tool.py` (makes the network-boot setting, works on files only), `tftp_tool.py` (hands the RAM image to the box) |
| `docs/` | `GETTING_STARTED.md` (new to this? start here), `BUILD.md` (building the firmware), `FLASHING.md` (installing it by hand), `SETUP.md` (using the box and the apps), `TROUBLESHOOTING.md` (known problems and fixes) |

## Start here

1. New to building firmware? Read `docs/GETTING_STARTED.md` first: it explains the words and sets up your PC.
2. Read the disclaimer above, then `docs/BUILD.md` and `docs/FLASHING.md` completely, before touching the box.
3. Build the firmware with your own signing key: `docs/BUILD.md`.
4. Install it by hand, step by step: `docs/FLASHING.md`. Back up your own flash first.
5. Set up the box and your computers: `docs/SETUP.md`. If something goes wrong: `docs/TROUBLESHOOTING.md`.

## Windows app download

Ready-made installers of the Windows app may be published under **Releases**, together with their SHA-256
checksums.

> **The .exe is not code-signed, so Windows SmartScreen will warn you. The full source is here: review it, or
> build it yourself. Use at your own risk.**

- Check the SHA-256 checksum of the download before you run it.
- The installer contains only the OpenCapsule Backup app and restic. It never contains Windows PE or any other
  Microsoft component; the recovery stick is made on your own PC from your own Windows.

## Getting help and helping

- Questions: GitHub **Discussions** first (`SUPPORT.md`). Help is best-effort; there is no warranty.
- Bugs and ideas: issues (`CONTRIBUTING.md`). Security problems: privately (`SECURITY.md`).
- Everyone is welcome; please follow `CODE_OF_CONDUCT.md`.

## Licences

Copyright (C) 2026 Muhammad Amir.


- Firmware additions: GPL-2.0-only, the same as OpenWrt (see `LICENSE`).
- Programs inside the firmware images keep their own licences (see `THIRD_PARTY_LICENSES.md`).
- Windows app: see `windows/` (restic: BSD-2-Clause, `windows/licences/`).
