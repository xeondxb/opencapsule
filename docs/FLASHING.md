# Flashing OpenCapsule by hand (A1470 tower)

> **Disclaimer. Read this first.**
> OpenCapsule is an independent, educational hobby project. It is not affiliated with or endorsed by Apple.
> There is **NO WARRANTY** and no guarantee of any kind. You follow this guide entirely **at your own risk**.
> Flashing can **permanently damage your device** and void any warranty. If your hardware breaks, that is your
> responsibility. Setting up OpenCapsule **erases the box's internal disk**. **Wi-Fi is not supported**: the box
> works over a network cable only. Always **keep your own backup** of the original firmware (step 4) and of your
> data. The authors and contributors are not liable for any damage, data loss or other harm.
>
> AirPort and Time Capsule are trademarks of Apple Inc., used only to describe compatible hardware.

This guide describes the install by hand, with standard tools. Every command is shown. Nothing here is
automatic: you run each step, you check each result, and you stop when a result is not what the guide says.

Notes on the text:

- "The box" means the A1470 tower. "The PC" means your computer on the cable.
- Where a detail is not known for certain, the guide says **(not documented yet)**. Do not guess at those
  points. A wrong step can brick the box.
- MAC addresses are shown as `xx:xx:xx:xx:xx:xx`.

## Contents

1. What you need
2. Prepare the PC network
3. Get access on the original firmware
4. Back up the whole flash chip (twice)
5. Set the network-boot entry in NVRAM
6. Network-boot the RAM image and run the self-checks
7. Write OpenCapsule to the flash
8. First start from flash, checks, disk and password
9. Ways back
10. When something fails
- Appendix A: flash map
- Appendix B: the NVRAM block format

---

## 1. What you need

### Hardware

1. **An A1470 tower box. No other model.** The model ID on the original firmware is `TimeCapsule8,119`.
   The project was tested only on A1470 hardware, board 820-3403-C.
2. The internal hard disk fitted and connected. The self-check in step 6 needs it. **It is erased in step 8.**
3. One Ethernet cable from the box to the PC. A USB network adapter on the PC is fine. Your home network can
   stay on Wi-Fi. Use one of the box's **three LAN ports** (the ports side by side), not the single separate
   WAN port: on OpenCapsule the WAN port blocks the web admin and SSH.
4. A paper clip for the reset button on the back.
5. About 30 to 60 minutes when done by hand.

### PC software (any operating system)

1. An SSH client (for example OpenSSH, which comes with Windows 10/11, macOS and Linux).
2. A TFTP server that serves one file read-only: the project's `tools/tftp_tool.py` (any operating system), or
   for example Tftpd64 on Windows.
3. A DHCP server for the cable, **or** fixed addresses only (see step 2).
4. A SHA-256 tool: `sha256sum` (Linux, Git Bash), `shasum -a 256` (macOS), or `Get-FileHash -Algorithm SHA256`
   / `certutil -hashfile <file> SHA256` (Windows).
5. A way to compare two binary files: `cmp` (Linux, macOS, Git Bash) or `fc /b` (Windows cmd).
6. `dd` on the PC (Linux, macOS, Git Bash) to cut parts out of a dump.
7. A tool that speaks Apple's AirPort setup protocol (ACP, TCP port 5009): the project's `tools/acp_tool.py`.
   See step 3.
8. A tool to change one variable in a Broadcom CFE NVRAM block: the project's `tools/nvram_tool.py`. See step 5
   and Appendix B.
9. **Python 3.8 or newer** for the three tools (they need nothing else). On Windows the command is `py` instead
   of `python3`. New to all this? Read [the getting-started guide](GETTING_STARTED.md) first.

> **Windows users:** do the commands that save binary output (`ssh ... > file.bin`) in **cmd.exe** or
> **Git Bash**, not in Windows PowerShell 5. PowerShell 5's `>` turns binary data into text and corrupts
> the dump.

### The firmware files (you build them)

OpenCapsule publishes no ready-made images. Build both files yourself with `BUILD.md`:

| File | What it is | Written to flash? |
|---|---|---|
| `opencapsule-a1470-initramfs.bin` | The **RAM image**. The box loads it over the network into memory. | No, never |
| `opencapsule-a1470-sysupgrade.tar` | The **flash image**, signed with **your own** key (`BUILD.md` step 9). | Yes, in step 7 |

1. Copy both files to the PC you use for flashing.
2. Compute the SHA-256 of each file on that PC.
3. Compare with the values you wrote down after the build (`BUILD.md` steps 8 and 9).
4. **If a value differs, stop.** Copy the files again.

---

## 2. Prepare the PC network

The box expects these addresses on the cable:

| Who | Address | Used when |
|---|---|---|
| PC | **10.0.1.2**, mask 255.255.255.0, no gateway | always: the bootloader fetches the RAM image from this address |
| Box bootloader | 10.0.1.1 (set by the boot entry itself) | network boot |
| Box, original firmware | 10.0.1.1, or the address your DHCP server gives it | steps 3 to 5 |
| Box, OpenCapsule | the address your DHCP server gives it | steps 6 to 8 |
| Box, OpenCapsule, no DHCP lease | **192.168.254.1** (fallback, only while it has no lease) | steps 6 to 8 without DHCP |
| PC, second address (optional) | 192.168.254.2, mask 255.255.255.0 | to reach the fallback address |

### Steps

1. Give the PC's cable adapter the fixed address **10.0.1.2**, mask **255.255.255.0**, no gateway, no DNS.
2. Optional, if you do not run a DHCP server: add **192.168.254.2** / 255.255.255.0 as a second address on the
   same adapter. OpenCapsule answers at `https://192.168.254.1` while no DHCP server gives it an address.
3. Optional, a DHCP server on the cable: hand out addresses from **10.0.1.100 to 10.0.1.199**, mask
   255.255.255.0, **no router option**, server address 10.0.1.2. Bind it to the cable adapter only. Never run it
   on your home network.
4. Set up the TFTP server (do **not** start serving yet):
   - Bind it to **10.0.1.2**, UDP port 69.
   - Read-only. No uploads.
   - Make the RAM image available under the exact name **`a1470.bin`**. Copy
     `opencapsule-a1470-initramfs.bin` into the TFTP folder and rename the copy to `a1470.bin`.
   - Octet (binary) mode. The bootloader uses plain 512-byte blocks.
5. Allow the TFTP server (and the DHCP server, if used) through the PC's firewall on the cable adapter.
   A blocked firewall is the most common reason the box does not fetch the image.

What the bootloader asks for (after step 5): it sets its own address 10.0.1.1 / 255.255.255.0, then requests
the file **`a1470.bin`** by TFTP from **10.0.1.2**. It does not use DHCP for this.

---

## 3. Get access on the original firmware

> **Use only on a device you own.** These tools talk to your own box using its own admin password, through settings the device already provides. They do not crack, bypass or remove any lock, encryption or copy protection, and they contain no code or firmware from the original manufacturer. They change settings on your device. Use them only if you understand the risk, and only on hardware you own or are allowed to modify.

You need a root login (SSH) on the box's original firmware to read the flash and to change the boot entry.
The original firmware has a maintenance login that is off by default. You turn it on with Apple's setup
protocol (ACP).

### 3.1 Check the model

1. Connect the cable, switch the box on, wait about 2 minutes.
2. Find the box: it answers on TCP port **5009** at 10.0.1.1 or at an address from your DHCP server.
3. Optional check without a password: the box announces the mDNS service `_airport._tcp`. Its text record
   contains `model=TimeCapsule8,119` on an A1470. Any mDNS browser shows it.
4. **If the model is anything else, stop.**

### 3.2 Open the setup window with the reset button

1. Take a paper clip. Press the reset button on the back of the box for **about 2 seconds**, then let go.
   **Not longer than 4 seconds.**
2. This opens a **5-minute setup window**. It erases nothing.
3. In this window the box accepts the ACP password **`public`**.
   (An older note in the project says an empty password; the tested procedure used `public`.)
4. Right after the press the box reconfigures its network for a short time. If the first ACP request fails
   with "connection reset", retry for up to 3 minutes.

### 3.3 What to set over ACP

The project's `tools/acp_tool.py` does this. Run the commands on the PC, in the project folder, within the
5-minute setup window from 3.2. `10.0.1.1` is the box's address (use its DHCP address if it has one).

1. **Check** that the setup window is open (read only):
   ```
   python3 tools/acp_tool.py --host 10.0.1.1 --setup-window probe
   ```
   It prints the box's name and firmware version. If it fails with "connection reset" right after the reset
   press, try again for up to 3 minutes. If it says "wrong password?", the window is closed: press the reset
   button again (3.2).
2. **Set your admin password** (asked twice, 8 to 32 plain characters). The tool restarts the box with it:
   ```
   python3 tools/acp_tool.py --host 10.0.1.1 --setup-window --yes set-password
   ```
3. Wait about 2 minutes. **Switch on the maintenance login** (asks for the new password):
   ```
   python3 tools/acp_tool.py --host 10.0.1.1 get dbug
   python3 tools/acp_tool.py --host 10.0.1.1 --yes enable-ssh
   ```
   If `get dbug` already prints `0x3000`, the login is on and you can skip `enable-ssh`. The box restarts
   again; SSH answers about 2 minutes later.

Any other ACP tool works too (for example airpyrt-tools, MIT licence). What the commands above set:

| Order | Property | Value | Sign in with | Effect |
|---|---|---|---|---|
| 1 (check) | `syNm` (read) | (box name) | `public` | if it reads, the setup window is open |
| 2 | `syPW` | your new admin password, as bytes, 8 to 32 ASCII characters | `public` | sets the admin password; it is valid at once |
| 3 | `acRB` | integer `0` | the **new** password | restarts the box (about 2 minutes) |
| 4 (check) | `dbug` (read) | 4-byte big-endian integer | the new password | `0x3000` means the maintenance login is already on |
| 5 | `dbug` | integer **`0x3000`** (4 bytes, big-endian) | the new password | turns on the maintenance login (SSH) |
| 6 | `acRB` | integer `0` | the new password | restarts the box; SSH (TCP port 22) is open after the restart |

Notes:

- ACP sends the password only lightly scrambled. Use it **only on the direct cable**.
- Keep the password to yourself. Do not write it into any file you share.

### 3.4 Sign in over SSH

1. Wait until TCP port 22 answers (about 2 minutes after the last restart).
2. Sign in as **`root`** with the admin password from 3.3:
   ```
   ssh root@10.0.1.1
   ```
   (Use the box's DHCP address instead of 10.0.1.1 if it has one.)
3. On the original firmware, start every command with this path setting, or tools are not found:
   ```
   PATH=/sbin:/usr/sbin:/bin:/usr/bin; export PATH
   ```
4. The original firmware's SSH server only offers old key types, which new SSH clients switch off. If `ssh`
   says "no matching host key type found" or "no matching key exchange method found", add these options
   (they only apply to this command):
   ```
   ssh -o HostKeyAlgorithms=+ssh-rsa -o PubkeyAcceptedAlgorithms=+ssh-rsa -o KexAlgorithms=+diffie-hellman-group14-sha1 root@10.0.1.1
   ```
   Use the same options in every `ssh` command of steps 3 to 5 if your client needs them. To save typing,
   you can put them in your SSH settings file (`~/.ssh/config`) for this address only:
   ```
   Host 10.0.1.1
       HostKeyAlgorithms +ssh-rsa
       PubkeyAcceptedAlgorithms +ssh-rsa
       KexAlgorithms +diffie-hellman-group14-sha1
   ```
   Remove these lines after the install: OpenCapsule itself uses modern keys.

### 3.5 Check that it is an A1470 tower

1. Save the kernel messages on the PC:
   ```
   ssh root@10.0.1.1 "PATH=/sbin:/usr/sbin:/bin:/usr/bin; dmesg; cat /var/run/dmesg.boot" > dmesg.txt
   ```
2. Search `dmesg.txt` for **`vendor 0x1b21 product 0x0611`**. This is the internal-disk (SATA) controller.
   Only the tower has it.
3. **If it is not there, stop.**

---

## 4. Back up the whole flash chip (twice)

The box has one **32 MiB** flash chip (64 KiB sectors). Back it up **before anything is written**. You read
it **twice** and compare. If the two reads differ, **stop**: write nothing. If it repeats, the chip may be
failing.

The backup belongs **only to this unit**. Never write one unit's backup to another box.

### 4.1 What the original firmware exposes

| Device on the original firmware | Chip offset | Size (bytes) | Contents |
|---|---|---|---|
| `/dev/rflash4c` | 0x0000000 | 0x00A0000 (655,360) | bootloader (0x000000-0x07FFFF), NVRAM (0x080000-0x08FFFF), blank (0x090000-0x09FFFF) |
| `/dev/rflash3c` | 0x00A0000 | 0x0060000 (393,216) | board data (contains this unit's MAC as `ethaddr=`) |
| `/dev/rflash0c` | 0x0100000 | 0x0E00000 (14,680,064) | firmware bank 1 |
| `/dev/rflash1c` | 0x0F00000 | 0x0E00000 (14,680,064) | firmware bank 2 |
| `/dev/rflash2c` | 0x1D00000 | 0x02F0000 (3,080,192) | Apple's settings area |

What the original firmware does **not** expose:

- The **last 64 KiB** of the chip (0x1FF0000-0x1FFFFFF). You read it later from the RAM system (step 6.4).
- `/dev/rflash2c` is Apple's **translated view** of a journaled store, **not** the raw chip bytes. It will not
  match a raw read of the same area from the RAM system. That is expected.

### 4.2 Read each part twice

Run on the PC, in cmd.exe, Git Bash or a Unix shell (not Windows PowerShell 5). For each device in the table,
read it twice into two files. Example for the first one:

```
ssh root@10.0.1.1 "PATH=/sbin:/usr/sbin:/bin:/usr/bin; dd if=/dev/rflash4c bs=65536 2>/dev/null" > rflash4c.read1.bin
ssh root@10.0.1.1 "PATH=/sbin:/usr/sbin:/bin:/usr/bin; dd if=/dev/rflash4c bs=65536 2>/dev/null" > rflash4c.read2.bin
```

Repeat for `rflash3c`, `rflash0c`, `rflash1c` and `rflash2c`.

### 4.3 Check the reads

1. **Size:** each file must have exactly the size in the table. A short file means the read was cut off.
   Read it again.
2. **Same:** each `read1` must equal its `read2` (`cmp a b`, or `fc /b a b` on Windows, or compare SHA-256).
3. **This unit:** search the board file for its MAC address:
   ```
   grep -a -o "ethaddr=[0-9A-Fa-f:]*" rflash3c.read1.bin
   ```
   It prints `ethaddr=xx:xx:xx:xx:xx:xx`. Note this MAC. It is the identity of this unit. Check it again
   before every write in this guide; if a different MAC answers, a different box is on the cable: stop.
4. Optional: put the parts together in chip order (rflash4c, rflash3c, rflash0c, rflash1c, rflash2c). This
   gives 0x1FF0000 bytes = the chip without its last 64 KiB.
5. Write down the SHA-256 of every file in a `SHA256SUMS` file next to the dumps.
6. Copy the backup to a **second place** (another disk). Keep it safe. It is your only way back to the
   original firmware.

---

## 5. Set the network-boot entry in NVRAM

> **The bootloader area is never written.** The only write in the first 1 MiB of the chip is the
> **one 64 KiB NVRAM sector at chip offset 0x080000** (sector 8 of `/dev/rflash4.raw`), and only on
> **this** unit, built from **this unit's own** NVRAM that you read in step 4. Never use a block from
> another unit, a forum or a download: it holds that unit's own board settings.
>
> Sectors 0 to 4 of `/dev/rflash4.raw` hold the bootloader code. Erasing any of them bricks the box,
> and only a clip programmer could then help.

### 5.1 What the entry does

The bootloader (CFE) boots by itself from the command line in the NVRAM variable **`boot_config`**. On the
original firmware it is `airboot auto` (start firmware bank 1, fall back to bank 2 on a bad checksum).

You change **only** `boot_config` to this value, exactly, as one line:

```
ifconfig eth0 -addr=10.0.1.1 -mask=255.255.255.0;boot -tftp -raw -addr=0x8C000000 -max=0xE00000 10.0.1.2:a1470.bin;airboot auto
```

Meaning: at every start, set address 10.0.1.1, try to load `a1470.bin` by TFTP from 10.0.1.2 into RAM and
start it; if that fails, start the flash as before (`airboot auto`). A start without a TFTP server takes about
**40 seconds longer** because of the network tries. This entry is your permanent way back (section 9).

If your NVRAM already holds exactly this value, skip to step 6.

### 5.2 Build the new block on the PC

1. Cut sector 8 out of **this unit's** `rflash4c` dump:
   ```
   dd if=rflash4c.read1.bin of=nvram_orig.bin bs=65536 skip=8 count=1
   ```
   The result is exactly 65,536 bytes and starts with the ASCII text `FLSH`.
2. Check the original block:
   ```
   python3 tools/nvram_tool.py check nvram_orig.bin
   ```
   It must say `checksum OK` and list `boot_config` (normally `airboot auto`). Values that identify your unit
   are hidden in the output. If it says the network-boot value is already there, skip to step 6.
3. Make the new block, with **only** `boot_config` changed to the value in 5.1 (the tool follows the rules in
   **Appendix B** and checks its own result):
   ```
   python3 tools/nvram_tool.py set-boot nvram_orig.bin nvram_new.bin
   python3 tools/nvram_tool.py compare nvram_orig.bin nvram_new.bin
   ```
   `compare` must end with "only boot_config differs". If you use another tool, it must follow Appendix B
   exactly; if not, **stop here**.
4. What `compare` checks, and what you can check by hand:
   - exactly 65,536 bytes;
   - starts with `FLSH`; its CRC-8 is valid;
   - same variables, **same order**, all values identical to `nvram_orig.bin` except `boot_config`;
   - the CRC of `nvram_orig.bin` was valid too (if not, stop: nothing is changed).

### 5.3 Write the block on the box

Every command below runs on the box (original firmware, root SSH session from step 3.4, with the `PATH`
setting). The write device is **`/dev/rflash4.raw`** (the erase works only on the `.raw` device).

1. **Unit check.** Read the board data again and check the `ethaddr` is still this unit's MAC (step 4.3).
2. **Nothing changed since the backup.** Read the first 10 sectors and compare them with your `rflash4c` dump:
   ```
   ssh root@10.0.1.1 "PATH=/sbin:/usr/sbin:/bin:/usr/bin; dd if=/dev/rflash4.raw bs=65536 count=10 2>/dev/null" > flash4_now.bin
   ```
   `flash4_now.bin` must equal `rflash4c.read1.bin`. If not, stop: write nothing.
3. **Copy both files to the box's RAM disk** (`/tmp`): the new block, and the whole current `flash4` as an
   emergency copy.
   ```
   ssh root@10.0.1.1 "cat > /tmp/nvram_new.bin" < nvram_new.bin
   ssh root@10.0.1.1 "cat > /tmp/flash4_full.bin" < rflash4c.read1.bin
   ```
4. **Read both copies back** to the PC and compare them with the originals:
   ```
   ssh root@10.0.1.1 "PATH=/sbin:/usr/sbin:/bin:/usr/bin; dd if=/tmp/nvram_new.bin bs=65536 2>/dev/null" > check_nvram.bin
   ssh root@10.0.1.1 "PATH=/sbin:/usr/sbin:/bin:/usr/bin; dd if=/tmp/flash4_full.bin bs=65536 2>/dev/null" > check_flash4.bin
   ```
   Both must be identical to what you sent. If not, stop: nothing is written yet.
5. **Erase sector 8 only.** Type the number carefully: **8**, nothing else.
   ```
   flashctl /dev/rflash4.raw erase 8
   ```
   It must end with exit status 0 (`echo $?` prints `0`). If the erase fails, do not switch the box off;
   nothing else was touched.
6. **Write the new block to sector 8:**
   ```
   dd if=/tmp/nvram_new.bin of=/dev/rflash4.raw bs=65536 seek=8 count=1
   ```
7. **Read back twice** (from the PC, as in item 2, into `back1.bin` and `back2.bin`). Each must equal:
   the first 8 sectors of your dump + `nvram_new.bin` + sector 9 of your dump. In other words: sectors 0-7 and
   9 unchanged, sector 8 = `nvram_new.bin`. On the PC, build that expected file and compare:
   ```
   dd if=rflash4c.read1.bin of=expected.bin bs=65536 count=8
   cat nvram_new.bin >> expected.bin
   dd if=rflash4c.read1.bin bs=65536 skip=9 count=1 2>/dev/null >> expected.bin
   cmp back1.bin expected.bin && cmp back2.bin expected.bin && echo "sector 8 written correctly"
   ```
   (On Windows, run this in Git Bash.) It must print "sector 8 written correctly".
8. If only sector 8 differs from what you expect: **keep the power on**, erase sector 8 again and write the
   **original** sector back from the emergency copy:
   ```
   flashctl /dev/rflash4.raw erase 8
   dd if=/tmp/flash4_full.bin of=/dev/rflash4.raw bs=65536 skip=8 seek=8 count=1
   ```
   then read back again. If **any other sector** differs: **do not switch the box off**, write nothing more,
   and ask the project for help.

Safety net from the bootloader analysis: if the NVRAM block at 0x80000 is damaged (bad magic or CRC), the
bootloader falls back to its built-in defaults (`boot_config=airboot auto`) and writes them back. A damaged
block therefore restarts the original firmware, without your network-boot entry.

---

## 6. Network-boot the RAM image and run the self-checks

Nothing is written to the flash in this step.

### 6.1 Boot the RAM image

1. Start the TFTP server (step 2) with `a1470.bin`. Start the DHCP server too, if you use one.
2. Restart the box from the SSH session:
   ```
   reboot
   ```
   Or switch the box off, count to 5, and switch it on.
3. Watch the TFTP server log. Within about 1 minute the box requests `a1470.bin` and the transfer finishes.
4. If nothing asks for the file: check the firewall and the cable, then switch the box off for 5 seconds and on
   again. If it still does not ask, the box starts its old firmware as before (nothing is broken).
5. The RAM system needs about 1 to 2 minutes to start. It is then reachable at its DHCP address, or at
   `https://192.168.254.1` without DHCP.

### 6.2 First setup on the RAM system

1. Open `https://<box address>` in a web browser. The browser warns about the box's own certificate; that is
   expected.
2. The box is at **first setup**. Set an admin password (10 to 128 characters) and accept the terms shown.
3. With an admin password set, SSH is on (cable/LAN side only) and password login is allowed. Sign in as
   **`root`** with that password:
   ```
   ssh root@<box address>
   ```
   This password lives in RAM only. It is gone when the box restarts.

### 6.3 Self-checks (all must pass)

Run on the box:

1. **RAM system, not flash.** `cat /proc/mounts` must **not** contain ` /rom squashfs`.
2. **A1470.** `cat /proc/device-tree/compatible` contains `a1470`.
3. **Unit check.** The board data still has this unit's MAC:
   ```
   grep -a -o "ethaddr=[0-9A-Fa-f:]*" /dev/mtd3ro
   ```
   (If `grep -a` is not available on the box, copy `/dev/mtd3ro` to the PC and search it there.)
4. **Flash layout.** `cat /proc/mtd` must list exactly these nine partitions, in this order:
   `cfe, nvram, cfe-blank, board, kernel, rootfs_data, airboot-trailer, system, apple-config`
   (`mtd0` to `mtd8`). If not, stop.
5. **32 KiB memory reservation.**
   ```
   /usr/sbin/a1470-memcheck; echo $?
   ```
   Exit status must be `0`.
6. **Temperature sensors.** At least one plausible reading (5 to 75 °C):
   ```
   for f in /sys/class/hwmon/hwmon*/temp*_input; do echo $(cat ${f%/*}/name) $(cat $f); done
   ```
   Values are in thousandths of a degree (for example `38000` = 38 °C).
7. **Internal disk.** A disk on the SATA port with a size above 0:
   ```
   for d in /sys/block/sd?; do echo ${d##*/} $(cat $d/size) $(readlink $d); done
   ```
   The line for the internal disk contains `/ata`. Size is in 512-byte sectors.
8. **Front light.** `ls /sys/class/leds` shows `amber:status` and `green:status`. Optional blink test:
   ```
   /usr/sbin/oc-led stage-net; sleep 1; /usr/sbin/oc-led safe; sleep 1; /usr/sbin/oc-led release
   ```

**If any check fails, stop.** Nothing has been installed. Switch off the TFTP server and restart the box: it
starts its old firmware.

### 6.4 Read the complete chip from the RAM system (twice)

The RAM system can read the whole chip, including the last 64 KiB that the original firmware hides. Read the
nine partitions in order, twice each:

| mtd | Name | Chip offset | Size |
|---|---|---|---|
| 0 | cfe | 0x0000000 | 0x0080000 |
| 1 | nvram | 0x0080000 | 0x0010000 |
| 2 | cfe-blank | 0x0090000 | 0x0010000 |
| 3 | board | 0x00A0000 | 0x0060000 |
| 4 | kernel | 0x0100000 | 0x0400000 |
| 5 | rootfs_data | 0x0500000 | 0x09F0000 |
| 6 | airboot-trailer | 0x0EF0000 | 0x0010000 |
| 7 | system | 0x0F00000 | 0x0E00000 |
| 8 | apple-config | 0x1D00000 | 0x0300000 |

Example (on the PC, not PowerShell 5):

```
ssh root@<box address> "cat /dev/mtd0ro" > ram_mtd0.read1.bin
ssh root@<box address> "cat /dev/mtd0ro" > ram_mtd0.read2.bin
```

Repeat for `mtd1ro` to `mtd8ro`. Then:

1. Each file has the size in the table, and each `read1` equals its `read2`.
2. Put the nine `read1` files together in order: this is `chip_full.bin`, exactly 32 MiB (33,554,432 bytes).
3. Compare it with your original-firmware backup:
   - 0x000000-0x07FFFF (bootloader): **identical**;
   - 0x080000-0x08FFFF (NVRAM): **identical to `nvram_new.bin`**;
   - 0x090000-0x1CFFFFF (blank, board, bank 1, bank 2): **identical**;
   - 0x1D00000-end (Apple's settings area): **differs**. That is expected (translated view vs raw bytes).
4. If anything else differs, stop. Nothing is installed yet.
5. Save `chip_full.bin` and its SHA-256 with your backup, in two places.

---

## 7. Write OpenCapsule to the flash

### What gets written

| Partition | Chip range | Written? |
|---|---|---|
| cfe, nvram, cfe-blank, board | 0x000000-0x0FFFFF | **never** (read-only in OpenCapsule's device tree) |
| kernel (start of bank 1) | 0x100000-0x4FFFFF | yes |
| rootfs_data (rest of bank 1) | 0x500000-0xEEFFFF | erased (settings) |
| airboot-trailer (last sector of bank 1) | 0xEF0000-0xEFFFFF | yes, **last** |
| system (bank 2) | 0xF00000-0x1CFFFFF | yes |
| apple-config | 0x1D00000-end | **never** (read-only) |

Both original firmware banks are replaced. Your backup from step 4 is the way back.

### Steps

1. **Unit check** again (step 6.3 item 3).
2. **Copy the flash image to the box's RAM disk:**
   ```
   ssh root@<box address> "cat > /tmp/oc_fw.tar" < opencapsule-a1470-sysupgrade.tar
   ```
   (Alternative: `scp -O opencapsule-a1470-sysupgrade.tar root@<box address>:/tmp/oc_fw.tar`. The `-O`
   switch makes newer OpenSSH use the classic copy protocol.)
3. **Verify 1: SHA-256 on the box.**
   ```
   sha256sum /tmp/oc_fw.tar
   ```
   It must equal the value you checked on the PC in step 1. If not, stop: nothing is written.
4. **Verify 2: image check.**
   ```
   sysupgrade -T /tmp/oc_fw.tar; echo $?
   ```
   Exit status must be `0`. The A1470 check refuses the image unless: it has a kernel and a squashfs root;
   the sizes fit; the new kernel's device tree reserves the low 32 KiB of RAM; and it is signed with an
   key that is built into the running RAM image (your key, `BUILD.md` step 6). On success the output includes `a1470: signed by OpenCapsule`. If the exit status
   is not 0, stop: nothing is written.
5. **Switch off the TFTP server on the PC now.** From here the box must start from its flash.
6. **Write:**
   ```
   sysupgrade -n /tmp/oc_fw.tar
   ```
   `-n` means: do not keep old settings. The SSH session ends by itself.
7. **Do not switch the box off.** What happens:
   - About **6 minutes** of writing. The light blinks orange; that is normal.
   - Order inside the write: the trailer is erased first (the bootloader then refuses bank 1, so a half-written
     image is never started), then bank 2 (system), then the kernel, then the trailer **last**, then the
     settings area is erased.
   - The box restarts by itself. About 40 seconds of network-boot tries (no TFTP server answers), then it
     starts from the chip.
   - The first start makes the box's own web certificate: about 1 to 2 minutes more.
   - In the tested run, the web page was up about 10 minutes after the write began.
8. If the box is not back after about 12 minutes: **wait 5 more minutes** before you touch the power. Then see
   section 10.

---

## 8. First start from flash, checks, disk and password

### 8.1 First start and first setup

1. Open `https://<box address>` (or `https://192.168.254.1` without DHCP). The box is at **first setup**.
2. Set the admin password (10 to 128 characters). This is now **your** password for the box. Keep it safe.
3. Sign in over SSH as `root` with this password (step 6.2 item 3).
4. **Running from flash:** `cat /proc/mounts` **must** contain ` /rom squashfs`.
5. **Build:** `cat /etc/opencapsule_build` shows the build you made.
6. Run the **self-checks** of step 6.3 (items 2 to 8) again.

### 8.2 Read-back verification (twice)

Compare what is on the chip with the image. On the PC, split the image the same way the box writes it:

1. Unpack the tar: it holds `sysupgrade-<board>/kernel` and `sysupgrade-<board>/root`.
2. The **kernel** part = the `kernel` member **without its last 65,536 bytes**.
3. The **trailer** part = the **last 65,536 bytes** of the `kernel` member.
4. The **system** part = the whole `root` member.
5. Compute the SHA-256 and byte length of each part on the PC.

On the box, read the same number of bytes from each partition and hash them. Replace `<len>` with the
part's length in bytes:

```
head -c <kernel len> /dev/mtd4ro | sha256sum
head -c 65536 /dev/mtd6ro | sha256sum
head -c <root len> /dev/mtd7ro | sha256sum
```

All three must equal the PC values. Then check that the protected areas are unchanged:

```
sha256sum /dev/mtd0ro /dev/mtd1ro /dev/mtd3ro
```

- `mtd0ro` (cfe) = SHA-256 of the first 0x80000 bytes of your backup;
- `mtd1ro` (nvram) = SHA-256 of `nvram_new.bin`;
- `mtd3ro` (board) = SHA-256 of your board dump (`rflash3c`).

Do the whole read-back **twice**. Both rounds must match.

### 8.3 Restart test

1. Switch the box off, count to 5, switch it on. (TFTP server still off.)
2. The light goes from amber to green after about 2 minutes. In the tested run it was back in about
   1.5 minutes.
3. Sign in again. `cat /proc/mounts` contains ` /rom squashfs` (started from the chip). Run the self-checks
   again.

### 8.4 Disk setup (erases the internal disk)

1. In the web admin, open the **Disks** page. Under the internal disk, click **Set up this disk…** (on a disk
   that was used before: **Erase and set up…**).
2. The wizard shows the disk model and size. **Everything on the disk is deleted.** There is no backup of it.
3. Leave **"Use 2 GB of the disk as extra memory (recommended)"** ticked. The box has little memory of its own,
   and large backups need it.
4. To confirm, type the drive name the wizard shows, then click **Erase and set up**. Leave the box switched on;
   the page shows "Step … of …" and updates by itself. In the tested run it took about 1 minute for a 2 TB disk.
5. When the window says **Done**, click **Close**. The Disks page then shows **"The backup disk is ready"**. (In
   Advanced mode the wizard also offers the size of the system area; keep the 32 GB it suggests.) If the wizard warns about an SMR disk, the disk works but can be
   slow when large backups are rewritten (see [the troubleshooting guide](TROUBLESHOOTING.md)).

### 8.5 Next steps

1. Connect the box to your home router with a network cable.
2. Find it at `https://opencapsule.local` or in the router's device list (name OpenCapsule).
3. Sign in with your admin password.
4. On the **Backups** page, add a backup user.
5. On your Mac: System Settings > General > Time Machine > Add Backup Disk, choose OpenCapsule, sign in with
   the backup user.

The reset button on OpenCapsule: hold it **10 seconds or more** (fast amber blink) to return the box to first
setup. This clears the admin password, SSH keys and the backup users' passwords. Your backups stay on the disk.

---

## 9. Ways back

### 9.1 Network boot (always available)

The NVRAM entry from step 5 makes the bootloader try TFTP at **every** start. With the PC at 10.0.1.2 and a
TFTP server offering `a1470.bin`, the box starts the RAM image, **whatever is in the flash**. The bootloader
and NVRAM are never written by OpenCapsule, so this way stays open.

1. Set up the PC as in step 2. Start the TFTP server with the RAM image as `a1470.bin`.
2. Switch the box off, count to 5, switch it on.
3. Continue with step 6.2.

### 9.2 Back to the original firmware (from your own backup)

Use **only this unit's own** original-firmware backup from step 4. Check its SHA-256 against your
`SHA256SUMS`, and check that its board data shows this unit's MAC. **Never use another unit's backup.**

**On the PC**, cut the four parts out of your bank dumps (`rflash0c` = bank 1, `rflash1c` = bank 2):

```
dd if=rflash0c.read1.bin of=part_kernel.bin      bs=65536 count=64
dd if=rflash0c.read1.bin of=part_rootfs_data.bin bs=65536 skip=64 count=159
dd if=rflash0c.read1.bin of=part_trailer.bin     bs=65536 skip=223 count=1
cp rflash1c.read1.bin part_system.bin
```

(On Windows cmd, use `copy /b` instead of `cp`.)

Sizes: kernel 4,194,304; rootfs_data 10,420,224; trailer 65,536; system 14,680,064 bytes.

**On the box:**

1. Network-boot the RAM image (9.1) and sign in (6.2). Check it runs from RAM (no ` /rom squashfs` in
   `/proc/mounts`) and run the unit check.
2. Write in this **order**: trailer erased first, then bank 2, then bank 1, then the trailer last.
   ```
   mtd erase airboot-trailer
   ```
3. For each part, in the order **system, kernel, rootfs_data, airboot-trailer**:
   1. Copy it to the box: `ssh root@<box address> "cat > /tmp/oc_part.bin" < part_system.bin`
   2. Check: `sha256sum /tmp/oc_part.bin` = the PC's SHA-256 of that part.
   3. Write: `mtd write /tmp/oc_part.bin system` (use the matching partition name).
   4. Read back: `sha256sum /dev/mtd7ro` (mtd number from the table in 6.4) = the part's SHA-256.
   5. If a write or read-back fails: **do not switch the box off**. Write that part again.
4. `rm -f /tmp/oc_part.bin`
5. **Switch off the TFTP server** on the PC. Then `reboot`.
6. The original firmware needs about 2 minutes. It answers on ACP port 5009 again.

Not written by this procedure: bootloader, NVRAM (boot entry), board data, Apple's settings area.
The network-boot entry stays: it adds about 40 seconds to each start and keeps the way back open.

Afterwards you can turn the maintenance login off again over ACP: `dbug` = `0`, then `acRB` = `0`.
Set the box up again with Apple's own setup app.

Removing the network-boot entry (writing your original NVRAM sector 8 back from the original firmware, with the
same erase and write steps as 5.3 item 8): technically the same operation, but not part of the tested
procedure: (not documented yet).

### 9.3 If the bootloader itself fails

Not expected, because it is never written. Only a flash clip programmer (for example a CH341A with a WSON8
probe) could help, by writing your `chip_full.bin` back. A tested procedure for this: (not documented yet).

---

## 10. When something fails

**General rule:** before step 7, nothing was written except the NVRAM boot entry (step 5). The box still
starts its old firmware when no TFTP server offers the RAM image. Every step is safe to repeat.

| What you see | What it means | What to do |
|---|---|---|
| Nothing answers on the cable | box off, wrong cable/adapter, wrong PC address | check the cable and that the PC has 10.0.1.2; switch the box off for 5 s and on |
| ACP refuses `public` | the setup window is closed (it lasts 5 minutes) | press reset for about 2 s again (not longer than 4 s) |
| "Connection reset" right after the reset press | the box is still reconfiguring its network | retry for up to 3 minutes |
| Model is not `TimeCapsule8,119`, or no `vendor 0x1b21 product 0x0611` | not an A1470 tower | stop; this guide is not for this box |
| A dump is shorter than the table says | the read was cut off | read it again; always check the size |
| The two reads of a part differ | unreliable read, maybe a failing chip | stop; write nothing; try again later |
| The board data shows a different MAC | a different box is on the cable | stop; use only that box's own files |
| NVRAM CRC of the original block is bad, or no `boot_config` in it | unexpected format | stop; change nothing |
| `flash4_now.bin` differs from your dump (5.3 item 2) | the area changed since the backup | stop; write nothing; back up again |
| `flashctl ... erase 8` fails | the erase did not run | do not switch off; nothing else was touched |
| NVRAM read-back differs only in sector 8 | the write did not take | keep power on; write the original sector back (5.3 item 8) |
| NVRAM read-back differs in any other sector | serious | keep power on; write nothing more; ask the project |
| The box never asks for `a1470.bin` | firewall, wrong PC address, wrong file name, or no boot entry | allow the TFTP server in the firewall; PC must be 10.0.1.2; file name exactly `a1470.bin`; switch the box off and on |
| The RAM system does not answer within 8 minutes | slow start or network problem | switch the box off and on; try `https://192.168.254.1` with the PC at 192.168.254.2 |
| A self-check fails | missing disk, sensors, lights or memory reservation | stop; nothing is installed; restart without TFTP to get the old firmware back |
| `sha256sum` on the box differs | the copy is damaged | copy again; nothing is written |
| `sysupgrade -T` fails | wrong, unsigned or damaged image | stop; check that the image was signed with the same key as the RAM image (`BUILD.md` steps 6 and 9); nothing is written |
| During the write (step 7) | - | **do not switch the box off**; wait at least 5 more minutes after the expected end |
| The box does not come back after the write | write interrupted, or start problem | wait 5 more minutes, then switch off and on **with the TFTP server on**: it network-boots (9.1); then install again from step 6 |
| After the write, `/proc/mounts` has no ` /rom squashfs` | the box did not start from the flash | check the TFTP server is off; restart; else install again from step 6 |
| A read-back after the write differs | the chip does not hold the image | do not use the box; network-boot (9.1) and install again, or go back (9.2) |

---

## Appendix A: flash map

32 MiB SPI flash (MX25L25635 family), 64 KiB sectors.

| Chip range | Original firmware device | OpenCapsule partition | OpenCapsule access |
|---|---|---|---|
| 0x0000000-0x007FFFF | rflash4c (part) | cfe (mtd0) | read-only |
| 0x0080000-0x008FFFF | rflash4c (part) | nvram (mtd1) | read-only |
| 0x0090000-0x009FFFF | rflash4c (part) | cfe-blank (mtd2) | read-only |
| 0x00A0000-0x00FFFFF | rflash3c | board (mtd3) | read-only |
| 0x0100000-0x04FFFFF | rflash0c (bank 1) | kernel (mtd4) | writable |
| 0x0500000-0x0EEFFFF | rflash0c (bank 1) | rootfs_data (mtd5) | writable |
| 0x0EF0000-0x0EFFFFF | rflash0c (bank 1) | airboot-trailer (mtd6) | writable |
| 0x0F00000-0x1CFFFFF | rflash1c (bank 2) | system (mtd7) | writable |
| 0x1D00000-0x1FEFFFF | rflash2c (translated view) | apple-config (mtd8) | read-only |
| 0x1FF0000-0x1FFFFFF | not exposed | apple-config (mtd8) | read-only |

How the bootloader picks what to start (`airboot auto`): it loads bank 1 (14 MiB) into RAM and checks an
Adler-32 checksum and length stored in the trailer at chip 0xEFFFE0. If it matches, it starts bank 1. If not,
it tries bank 2. There is no boot counter: an image with a correct checksum that hangs is not detected. That
is why the network-boot entry matters.

## Appendix B: the NVRAM block format

This is the format of the 64 KiB block at chip offset 0x80000 (Broadcom CFE "FLSH" block), as the project
analysed it. Use it to check any tool before you trust it with your box.

**Header (20 bytes, little-endian):**

| Bytes | Field |
|---|---|
| 0-3 | magic, ASCII `FLSH` |
| 4-7 | `len`: header + variable area, in bytes |
| 8-11 | `crc_ver_init`: the **lowest byte (byte 8) is the CRC-8**; bytes 9-11 are other fields, keep them |
| 12-15 | `refresh`: keep |
| 16-19 | `ncdl`: keep |

**Variable area** (from byte 20 to `len`): `key=value` strings, each ended by one zero byte. After the last
variable comes one more zero byte. Then zero bytes so that `len` is a multiple of 4.

**CRC-8:** Broadcom `hndcrc8` (reflected; table built with `c = (c >> 1) ^ 0xAB` when the low bit is set,
else `c >> 1`; the table starts `00 F7 B9 4E`). Start value 0xFF. Computed first over header **bytes 9 to 19**,
then, continuing, over the variable area (bytes 20 to `len`). The result goes into byte 8.

**Rules for changing `boot_config`:**

1. The original block's CRC must be valid, and `boot_config` must exist in it. Otherwise change nothing.
2. Keep every variable, in the same order, with the same value, except `boot_config`.
3. Recompute `len` and the CRC as above. The bootloader skips a `boot_config` of 0x1FC bytes or longer; the
   value in step 5.1 is far shorter.
4. If the new `len` is smaller than the old one, fill the bytes from the new `len` up to the old `len` with the
   byte found at the old `len` in the original block (normally 0xFF).
5. Keep every byte after that exactly as in the original block.
6. The result is exactly 65,536 bytes. Parse it again: CRC valid, same variables, same order, only
   `boot_config` changed.
