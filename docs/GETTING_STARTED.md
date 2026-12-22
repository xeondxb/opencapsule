# Getting started: from zero to your own OpenCapsule

This page is for you if you have never built firmware before. It explains the words, helps you set up your
PC, and tells you in which order to read the other guides. You don't need to know Linux: every command is
shown, and you can copy it.

> **No warranty.** OpenCapsule is a hobby project. You build and install it at your own risk. Installing it
> can permanently damage your box and erases the disk inside it. Read the disclaimer in the README first.

## What you will do

1. **Check your box.** OpenCapsule works on one model only (below).
2. **Set up a PC for building** (this page).
3. **Build the firmware yourself** ([the build guide](BUILD.md)). There are no ready-made files to download:
   you build your own, signed with your own key.
4. **Install it on the box** ([the install guide](FLASHING.md)): back up the box, test the new system from
   memory, then write it to the box.
5. **Set it up and use it** ([the setup guide](SETUP.md)).

If something goes wrong, see [the troubleshooting guide](TROUBLESHOOTING.md).

Plan on a weekend: a few hours for the first build (the PC does most of it alone) and about an hour for the
install, if you take your time.

## Check your box first

OpenCapsule only works on the **A1470** tower with the main board **820-3403-C**.

1. **Look at it.** The A1470 is the tall, square one. The older models are flat and wide.
2. **Read the model number.** It is in the small print on the bottom of the box: **A1470**.
3. **Ask the box.** Connect it and switch it on. It tells the network its model, `TimeCapsule8,119`, without
   a password. On a Mac: `dns-sd -B _airport._tcp`, then `dns-sd -L "<box name>" _airport._tcp`. On Linux:
   `avahi-browse -rt _airport._tcp`. Look for `model=TimeCapsule8,119`.
4. **The board number** `820-3403-C` is printed in white on the main board, along its lower edge under the
   metal cover. You only see it with the box open; you don't need to open it, because the install guide
   checks the hardware again (step 3.5).

If anything doesn't match, stop here.

## Words you will meet

| Word | What it means here |
|---|---|
| **Firmware** | The system that runs on the box, like Windows on a PC. OpenCapsule replaces the box's original firmware. |
| **OpenWrt** | A free Linux system for small network devices. OpenCapsule is built on it. |
| **Build** | Turning the source code into the files the box can run. Your PC does this. |
| **Flash chip** | The small memory chip on the board where the firmware lives. |
| **RAM image** | A firmware file the box runs from memory only. Used for testing; it changes nothing on the chip. |
| **Flash image** | The firmware file that is written to the chip. |
| **Signing key** | A pair of files you make yourself. The box only accepts firmware signed with your key. |
| **Terminal** | A window where you type commands. On Windows: the Ubuntu app (after WSL is set up), cmd.exe or Git Bash. On a Mac: Terminal. |
| **WSL 2** | "Windows Subsystem for Linux". Runs a real Linux (Ubuntu) inside Windows 10/11. |
| **Docker** | Runs the build inside a clean, separate Linux box (a "container"), so it works the same on every PC. |
| **Git** | Downloads the project and keeps it up to date. |
| **SSH** | Logs you in to the box over the network cable, to type commands on it. |
| **TFTP** | A very simple way to hand one file to the box over the cable during start-up. |
| **SHA-256 / checksum** | A long number calculated from a file. If two files have the same checksum, they are the same file. Used to check that nothing got damaged. |
| **NVRAM** | A small settings area on the chip. You change one setting there: "try the network first when starting". |

## Step 1: a PC for building

The build needs Linux. On Windows you get Linux through WSL 2. Either way, you need:

- about **60 GB of free disk space** (on Windows: on drive C:, where WSL keeps its files),
- about **8 GB of memory** for the build (16 GB in the PC is comfortable),
- an internet connection.

### On Windows 10 or 11

1. **Install WSL 2 with Ubuntu.** Right-click the Start button, choose **Terminal (Admin)** or
   **Windows PowerShell (Admin)**, and type:
   ```
   wsl --install -d Ubuntu
   ```
   Restart the PC when asked. After the restart an Ubuntu window opens and asks for a user name and a
   password. Choose any; this is your Linux user, separate from Windows. Write the password down.
2. **Install Docker Desktop** from docker.com (the free version is fine for personal use). During setup, keep
   **"Use WSL 2"** ticked. After the install, open Docker Desktop, go to **Settings → Resources → WSL
   integration** and switch on **Ubuntu**. Click **Apply & restart**.
3. **Give the build enough memory.** WSL uses half of the PC's memory by default. If your PC has 16 GB or
   less, open Notepad, write these two lines and save the file as `.wslconfig` in your Windows user folder
   (`C:\Users\<your name>\.wslconfig`, with the dot, no `.txt` at the end):
   ```
   [wsl2]
   memory=8GB
   ```
   Then, in PowerShell: `wsl --shutdown`, and start Docker Desktop again.
4. **Open Ubuntu** from the Start menu. From now on, **all build commands are typed in this Ubuntu window**.
   Check that Docker works:
   ```
   docker run --rm hello-world
   ```
   It prints "Hello from Docker!". If it says "command not found" or "permission denied", check step 2
   (WSL integration for Ubuntu) and restart Docker Desktop.
5. **Install Git inside Ubuntu:**
   ```
   sudo apt update && sudo apt install -y git
   ```
   `sudo` asks for the Ubuntu password from step 1.

### On Linux (Ubuntu or Debian)

```
sudo apt update && sudo apt install -y git docker.io
sudo usermod -aG docker $USER
```

Log out and in again (so your user may use Docker), then check: `docker run --rm hello-world`.

### On a Mac

Building on a Mac has **not been tested**. Use a Linux PC, or a Windows PC with WSL 2, for the build. A Mac is
fine for the install (step 3) and for backing up afterwards.

## Step 2: get the project

In the Ubuntu window (or a Linux terminal):

```
cd ~
git clone <repository address>
cd opencapsule
```

Use the address from the green **Code** button on the project's GitHub page; it ends in `.git`.

**Keep the project inside Linux** (in `~`, your Linux home folder), not on a Windows drive (`/mnt/c/...`).
On a Windows drive the build is much slower, and file permissions break it.

To open the folder in Windows Explorer (for example to copy the finished files later), type `explorer.exe .`
in the Ubuntu window.

## Step 3: build the firmware

Follow [the build guide](BUILD.md) from top to bottom, in the same Ubuntu window. All commands there start in
the `opencapsule` folder from step 2. At the end you have two files in the `out` folder:

- `opencapsule-a1470-initramfs.bin`: the RAM image, for testing,
- `opencapsule-a1470-sysupgrade.tar`: the flash image, signed with your key.

Keep your private key (`my-release.key`) safe. You need it again for every update.

## Step 4: a PC for the install

The install can run on the same PC or on any other Windows, Mac or Linux PC with a network port (a USB network
adapter is fine). Copy the two files from step 3 to that PC. Then install:

| What | Windows | Mac | Linux |
|---|---|---|---|
| **Python 3** (runs the project's tools in `tools/`) | python.org, tick **"Add python.exe to PATH"**; the command is `py` | already there as `python3`; if not, it offers to install it | `sudo apt install python3` |
| **Git Bash** (gives `dd`, `cmp`, `sha256sum`, `ssh`) | comes with Git for Windows (git-scm.com) | not needed | not needed |
| **SSH** | built in | built in | built in |
| **TFTP server** | `tools/tftp_tool.py` (or Tftpd64) | `tools/tftp_tool.py` | `tools/tftp_tool.py` |

The project brings three small tools for the install, in the `tools` folder. They need only Python:

| Tool | What it does | Used in |
|---|---|---|
| `tools/acp_tool.py` | Talks to the original firmware: sets the admin password and switches on the login (SSH) | install step 3 |
| `tools/nvram_tool.py` | Checks your NVRAM backup and makes the new block with the network-boot setting. Works on files only, never on the box | install step 5 |
| `tools/tftp_tool.py` | Hands the RAM image to the box over the cable | install steps 2 and 6 |

In the guides the tools are started with `python3 tools/...`. **On Windows type `py` instead of `python3`.**

**On Windows, use Git Bash (or cmd.exe) for the install commands**, not Windows PowerShell 5: PowerShell 5
damages binary files when it saves command output with `>`.

## Step 5: install, then set up

1. [The install guide](FLASHING.md): step by step, with a check after every step. When a check says
   **stop**, stop, and look in [the troubleshooting guide](TROUBLESHOOTING.md).
2. [The setup guide](SETUP.md): the disk, backup users, the Mac (Time Machine) and Windows (the OpenCapsule
   Backup app, which you can also build yourself).

## Questions

Ask on the project's GitHub page (Issues or Discussions). Please never post passwords, keys, MAC addresses,
serial numbers or your backup files there.
