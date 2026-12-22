# Troubleshooting OpenCapsule (A1470 tower)

> No warranty. You use OpenCapsule and this guide entirely at your own risk. Keep other copies of important data.

This page lists the real problems found while building and testing OpenCapsule on the A1470 tower
(board 820-3403-C). Each entry says what you see, why it happens, and what the firmware does about it now.

Most checks below use standard commands over SSH (`ssh root@<box address>`), for example `logread` for the
system log and `dmesg` for the kernel log.

## Contents

1. Memory self-check failed (PCIe and low-memory corruption)
2. Box freezes under long backups (SATA NCQ lockups)
3. Fan runs at full speed (missing temperature sensor driver)
4. Front light dark and reset button does nothing (GPIO lines)
5. Box refuses all connections on the LAN port (firewall)
6. Nothing answers on the WAN port
7. Wrong share name
8. Slow backups (SMB signing)
9. Backup or scan folders have the wrong date (UTC)
10. "There is no disk inside the box" (SATA link down or bad drive)
11. Disk "used by another system"
12. Disk is slow when large backups are rewritten (SMR disks)
13. Disk check after an unexpected stop
14. Disk reported an error
15. New disk never goes to sleep
16. Each connection takes about 25 seconds
17. The box shows up as "OpenCapsule-2"
18. Port scans only see port 22, or connections time out during a scan
19. Browser warns about the certificate
20. Recovering with network boot

---

## 1. Memory self-check failed (PCIe and low-memory corruption)

**Symptom**
- The front light is amber.
- The web admin says **"Backups are stopped: the memory self-check failed."** and **"The backup disk is
  locked read-only to protect it. Install a correct system image."**
- The Disks page says the disk is locked and offers no changes.
- On a system without the protection: the disk refuses to mount even though it is healthy, with kernel
  messages such as `orphan file block N: bad magic` or `bad extra_isize`.

**Cause**
- The bootloader maps PCI address 0x0000-0x7FFF (the PCIe root port's BAR0) to chip registers, not to RAM.
- The SATA controller sits on PCIe. When the kernel uses RAM 0x0000-0x7FFF as a disk read buffer, the data
  never reaches RAM. The read still reports success, so the kernel uses stale data as if it came from the
  disk, and chip registers can be overwritten.
- It happens only when the kernel happens to place a disk buffer there. A system can pass tests by luck and
  still be exposed.
- All other RAM was tested and receives disk data correctly.

**Fix in the firmware**
- The device tree reserves the low 32 KiB of RAM: `/memreserve/ 0x00000000 0x00008000;`. The kernel never
  uses that memory.
- At every start, before any disk is mounted, `a1470-memcheck` reads the device tree the kernel booted with.
  If the reservation is missing, every SATA disk is set read-only at block level (also disks added later),
  the backup share stays off, the light turns amber and the web admin shows the message above.
- `sysupgrade` refuses an image whose device tree lacks the reservation.

**What you can do**
- Check the result: `dmesg | grep a1470-memcheck`. A good start shows
  `a1470-memcheck: OK, low 32 KiB reserved`.
- If it failed, the image was built without the reservation. Do not use it with a backup disk. Build again
  from this repository (see `BUILD.md`) and make sure the device tree in `firmware/dts/` is used unchanged.
- Check an image before installing: `sysupgrade -T <image>` runs the same check.

## 2. Box freezes under long backups (SATA NCQ lockups)

**Symptom**
- After some gigabytes of backup traffic the box stops answering ping, SSH and the share. It does not
  restart by itself.
- Temperatures are normal just before. Power-cycling brings it back.
- The kernel log ends with lines like `ata1: illegal qc_active transition`, repeated many times.

**Cause**
- With NCQ (queued disk commands), the disk controller (an ASMedia AHCI chip on PCIe) loses track of which
  commands are in flight. The kernel freezes the port; the controller keeps interrupting and the first CPU
  hangs.
- The second CPU keeps feeding the hardware watchdog, so the watchdog does not restart the box.
- The fault is intermittent. A long test can pass and the next one can freeze.

**Fix in the firmware**
- NCQ is off, in two layers:
  - `/etc/modules.conf`: `options libata force=noncq` (the kernel is built with `CONFIG_ATA_FORCE=y`;
    libata is a module, so the option must be in this file, not on the kernel command line).
  - The disk's queue depth is set to 1 before mounting, and a hotplug rule
    (`/etc/hotplug.d/block/05-oc-noncq`) does the same for any SATA disk that appears.
- No speed was lost: the CPU is the limit, not the disk queue.
- If the kernel hangs anyway, soft- and hard-lockup detectors make it panic and restart after 10 seconds.
  The disk is then checked before backups resume (see section 13).

**What you can do**
- Check NCQ is off: `cat /sys/block/sda/device/queue_depth` must show `1`. `dmesg | grep -i noncq` shows
  the forced setting.
- Do not remove the option when you build your own image.

## 3. Fan runs at full speed (missing temperature sensor driver)

**Symptom**
- The fan runs very loud (about 11,600 rpm instead of about 3,100 rpm).
- The light is amber. The log shows `a1470-fand` reporting **"no board temperature"**.
- After about 2 minutes without a board temperature, the box shuts itself down safely (sharing stopped,
  disk unmounted and spun down, fan at full speed).

**Cause**
- The board temperatures come from an EMC1414 sensor. Its driver is the `emc1403` kernel module.
- An image built without that module cannot read the board temperature. The fan service then does what it
  is designed to do: fan at full speed, fault light on, safe shutdown.
- The chip's own temperature sensor is not used (it reads 418 °C on this board) and is disabled in the
  device tree.

**Fix in the firmware**
- The fan service (`a1470-fand`) runs the fan at full speed whenever a board temperature cannot be read or
  the fan stalls, and shuts the box down safely if the sensor stays missing.

**What you can do**
- Check the sensor: `ls /sys/class/hwmon/*/name` and `cat` them. You should see `emc1414`, `pwmfan` and,
  with a disk fitted, `drivetemp`.
- If `emc1414` is missing, the image lacks `emc1403.ko`. Rebuild and check that the module is in the image
  before you install it.
- Normal values: board about 22-40 °C, disk about 26-31 °C, fan about 3,100 rpm in automatic mode.
- The fan also runs at full speed if the board reaches its warning limit or the disk gets too hot. The
  Hardware page shows the limits.

## 4. Front light dark and reset button does nothing (GPIO lines)

**Symptom**
- The front light and the port lights stay dark, although the system runs.
- The reset button has no effect.

**Cause**
- The stock kernel gives this chip (BCM53018) only 16 GPIO lines.
- The light enable is GPIO 23 and the reset button is GPIO 22. Both are above line 15, so they are not
  reachable.

**Fix in the firmware**
- The kernel patch `firmware/patches/kernel/950-bcma-gpio-bcm53018-32-lines.patch` gives the chip 32 lines.
  The device tree drives GPIO 23 high and uses GPIO 22 for the reset button.

**What you can do**
- Make sure the patch is applied when you build. Check on the box that the GPIO chip has 32 lines
  (`/sys/kernel/debug/gpio`, if debugfs is mounted) and that GPIO 23 is held high.

## 5. Box refuses all connections on the LAN port (firewall)

**Symptom**
- The box answers ARP, but ping reports "port unreachable".
- The web admin (80/443), SSH (22) and the share (445) are refused.
- The cable is in a LAN port. Restarting the box does not help.

**Cause**
- The firewall ended up rejecting traffic on that port. How the setting got there is not known yet.

**Fix**
- Press and hold the **reset button for 2 to 9 seconds** (about 5 seconds is good). This is the
  **network reset**: network, DHCP and firewall settings go back to the defaults.
- The admin password, backup users and backups are **kept**.
- Right after the network reset, ping and the web admin answer again.

| Hold | What happens |
|---|---|
| less than 2 s | nothing (shown on the Hardware page as a button test) |
| **2-9 s** | **network reset**: network, DHCP and firewall back to the defaults. Password, users and backups kept |
| **10 s or more** | **full reset**: network reset, plus the admin password, SSH keys and the backup users' passwords are removed. Backups on the disk are kept |

Use the 10-second full reset only if the network reset did not help. After it, set a new admin password and
new user passwords. If you can sign in afterwards, check the log: `logread | grep -i opencapsule`.

## 6. Nothing answers on the WAN port

**Symptom**
- The box is plugged into your network through the single separate port. The admin page and backups do not
  answer.

**Cause**
- That port is the internet (WAN) port. The admin page and backups are blocked there on purpose.

**Fix**
- Use one of the three LAN ports (the ports side by side).

## 7. Wrong share name

**Symptom**
- A computer cannot find the backup share it was set up with, or looks for a share called `TimeMachine`.

**Cause**
- Earlier development builds called the share `TimeMachine`. OpenCapsule uses no Apple product names, so the
  share is now called **`Backups`**. Macs see it as **"Backups on OpenCapsule"**. The box is
  `OpenCapsule` / `opencapsule.local`.
- The folder on the disk is still `/mnt/tcdata/TimeMachine/<user>` (an internal name users never need).

**What you can do**
- On the Mac, open **System Settings → General → Time Machine → Add Backup Disk** and choose
  **"Backups on OpenCapsule"**. Sign in with the backup user's name and password.

## 8. Slow backups (SMB signing)

**Symptom**
- A backup copies at only about 12-13 MB/s (about 45 GB per hour). A first backup of 500 GB takes about
  11 hours.
- On the box, the first CPU is near 80-90 % busy while the disk is mostly idle.

**Cause**
- SMB signing computes AES-CMAC over every byte. The CPU (BCM53018, Cortex-A9 at 1 GHz) has no NEON and no
  AES instructions, so this runs in plain software. One connection uses one CPU core.
- The disk (about 62 MB/s) and the network (about 54-62 MB/s) are not the limit.
- Measured on the same box: signing required about 12.9 MB/s, no signing about 33-41 MB/s, encryption
  required about 4.3 MB/s.

**Fix in the firmware**
- SMB signing is **Off by default** (On / Auto / Off on the Backups page, in Advanced mode).
- When signing is used, AES-128-CMAC is offered first (about 3 times faster than GMAC on this CPU).
- Everything else stays strict: SMB3 only, sign-in required, no guests.
- The Overview lists signing On or Auto as a changed default.

**What you can do**
- Leave signing Off on a trusted cable or home network. Turn it On if you need protection against tampering
  on the network, and expect slower backups.
- Time Machine's own backup encryption (on the Mac) protects the data on the disk either way.
- Two computers backing up at once each get their own CPU core.

## 9. Backup or scan folders have the wrong date (UTC)

**Symptom**
- Date folders (for example in the Scans folder) and times are a day off. An evening scan is filed under the
  next day.

**Cause**
- The box ran on UTC. Folders were named by the UTC date, not your local date.

**Fix in the firmware**
- The time zone is taken from the browser at first setup. It is shown and can be changed on the **Time**
  page. Scheduled jobs and the date folders of new scans follow local time at once.

**What you can do**
- Open the Time page and choose your time zone. Folders made before the change keep their names.

## 10. "There is no disk inside the box" (SATA link down or bad drive)

**Symptom**
- The Overview or Disks page says **"There is no disk inside the box"**, although a disk is fitted (for
  example right after fitting a new disk).
- The kernel log shows `ata1: SATA link down (SStatus 1 SControl 310)`.

**Cause**
- The controller sees no link to the disk. This is a connection or hardware problem, not software, and not
  because the disk is new or empty.
- In testing it was a SATA data connector that was not seated properly. After reseating it, a new
  WD Red Plus 4 TB disk was found at once.

**What you can do**
1. Shut the box down safely (Power in the web admin) and unplug it.
2. Reseat both ends of the SATA data and power connections.
3. Start the box and check `dmesg | grep ata1`. A good link shows `SATA link up 3.0 Gbps`.
4. Still down: check that the disk spins up, test it in a PC or a USB adapter, or try another disk.

## 11. Disk "used by another system"

**Symptom**
- The Overview says **"The disk inside was used by another system."** Backups do not start.

**Cause**
- The disk holds partitions from another system (for example an old NAS system area). The box never erases
  a disk on its own.

**What you can do**
- Copy anything you still need from the disk first.
- Then set it up on the **Disks** page. This **erases the whole disk**; the page shows the model and size
  and asks you to type a confirmation.

## 12. Disk is slow when large backups are rewritten (SMR disks)

**Symptom**
- The Disks page warns that the model uses SMR recording.

**Cause**
- SMR disks (for example WD Red without "Plus" or "Pro") are slow when large amounts of data are rewritten.

**What you can do**
- For a backup box, prefer a CMR disk, for example WD Red Plus or Pro.

## 13. Disk check after an unexpected stop

**Symptom**
- After a power cut or a crash restart, the light is amber and the web admin says **"Checking the backup
  disk after an unexpected stop."** Backups pause.
- If the check finds problems: **"Backups are paused: the disk check found problems."**

**Cause**
- The file system was not closed cleanly.

**Fix in the firmware**
- The disk is mounted read-only (ext4 replays its journal), the backup share stays off, and `e2fsck -fn`
  checks it in the background.
- Clean: the disk goes back to read-write and the share turns on by itself. In testing this took about
  10-15 seconds on a small disk. A large, full disk takes longer.
- Problems: the disk stays read-only and the share stays off. Nothing is repaired without you. Your existing
  backups are untouched.

**What you can do**
- Wait for the check. If it reports problems, copy what you need, then decide on a repair yourself.

## 14. Disk reported an error

**Symptom**
- The web admin says **"Backups are paused: the disk reported an error."** The light is amber.

**Cause**
- The disk or controller failed during use. The kernel retried, then the file system switched itself to
  read-only (`errors=remount-ro`) to protect your backups.

**What you can do**
- Restart the box. It checks the disk read-only before backups resume, and keeps it read-only if errors
  were recorded.
- If it happens again, check the disk health on the Overview and Backups pages and plan a new disk.

## 15. New disk never goes to sleep

**Symptom**
- After setting up a new disk, it keeps writing for hours and never goes to standby.

**Cause**
- A fresh ext4 file system zeroes its inode tables in the background (`ext4lazyinit`) for hours.

**Fix in the firmware**
- The Disks page formats with `-E lazy_itable_init=0,lazy_journal_init=0`. Setup takes a little longer and
  the disk is quiet right after.

## 16. Each connection takes about 25 seconds

**Symptom**
- Connecting to the share takes about 25 seconds every time.

**Cause**
- Samba looks up the box's own name. With the local DNS switched off but still configured, each lookup
  waited for a 5-second timeout.

**Fix in the firmware**
- The box uses the router's DNS and has its own name in `/etc/hosts`. Connections are immediate.

## 17. The box shows up as "OpenCapsule-2"

**Symptom**
- After the network address was lost and regained quickly, the box announced itself with "-2" added to its
  name.

**Cause**
- The Bonjour service (Avahi) thought the name was taken and renamed itself.

**Fix in the firmware**
- After each new address, the box checks its Bonjour name and restarts the service if the name is wrong.

## 18. Port scans only see port 22, or connections time out during a scan

**Symptom**
- A fast port scan shows only port 22. A share connection made while a scan runs times out.

**Cause**
- The default OpenWrt firewall accepts at most 25 new TCP connections per second (burst 50), from any side.
  A port scan hits this limit.

**What you can do**
- Nothing for normal use: one Mac and the web admin stay far below the limit. Scan slowly if you test.
- The box listens on 22 (SSH), 80 (redirect to HTTPS only), 443 (web admin), 445 (share), 3702 (Windows
  discovery) and 5353/5355 (name discovery).

## 19. Browser warns about the certificate

**Symptom**
- The browser warns that the connection is not private on the first visit.

**Cause**
- The box makes its own certificate.

**What you can do**
- Compare the certificate fingerprint shown on the first-setup and sign-in pages with the one the browser
  shows, then continue. You can upload your own certificate later.

## 20. Recovering with network boot

**Symptom**
- The box does not start properly from the flash, or you want to test an image without writing it.

**How it works**
- The network-boot entry set during the install stays in the bootloader settings. At every start the
  bootloader first tries to fetch `a1470.bin` over TFTP from 10.0.1.2. If a PC offers it, the box runs that
  image from RAM, whatever is in the flash. OpenCapsule never writes the bootloader or its settings, so
  this way back stays open.
- Each start takes about 40 seconds longer because of these tries.

**Things that went wrong in testing**
- **The box never fetches the image:** a firewall on the PC dropped the TFTP request. Allow UDP port 69 in
  the PC's firewall. The PC must have 10.0.1.2 and the file must be named exactly `a1470.bin`.
- **The box falls back to the firmware in the flash during a RAM test:** after a safety restart (lockup,
  temperature) the bootloader finds no TFTP server if it was stopped after the first fetch, and starts the
  flash. Keep the TFTP server running for the whole RAM test, then switch the box off and on.
- **The RAM system does not answer on 10.0.1.x:** without a DHCP address the box uses 192.168.254.1. Give
  the PC 192.168.254.2 (mask 255.255.255.0) and open https://192.168.254.1.

**Steps**
- See `FLASHING.md`, section 9 "Ways back": 9.1 network boot, 9.2 back to the original firmware from your own
  backup. Section 10 there lists failures during the install.
