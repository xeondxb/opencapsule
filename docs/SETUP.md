# Setting up OpenCapsule

This guide starts after the firmware is installed (see `FLASHING.md`). It covers the first setup of the box,
backup users, Mac and Windows backups, and getting files back.

> No warranty: you use OpenCapsule at your own risk. Keep other copies of important data.

## 1. Connect the box

1. Connect one of the box's **three LAN ports** (the ports side by side) to your router with a network cable.
   The single separate port is the internet (WAN) port: the admin page and backups are blocked there on purpose.
2. Switch the box on. After about 2 minutes the light is steady.
3. On a computer in the same network, open **http://opencapsule.local**.
   - If that name does not open, look up the box's address in your router's list of devices and open it.
   - **Direct cable, no router:** the box uses **192.168.254.1** when no router gives it an address. Give
     the computer the address 192.168.254.2 (mask 255.255.255.0), then open http://192.168.254.1.

## 2. First setup

1. The first page asks you to read the disclaimer and choose the **admin password** (twice). Choose a long
   one and keep it safe: it protects the web admin.
2. The page shows the box's **certificate fingerprint**. The browser warns about the certificate on the first
   visit because the box makes its own; compare the fingerprint, then continue.
3. Sign in with the user `root` and your new password.

## 3. The backup disk

- The **Overview** page shows the disk, its health and free space.
- A new or unknown disk must be **prepared** once (**Disks** page). This **erases the disk**; the page shows the
  disk model and size and asks you to type a confirmation.
- After a power cut the box checks the disk first. Until the check is clean the backup share stays closed
  and the light shows amber; the page says why.

## 4. Backup users

Every computer gets its **own backup user**: that keeps backups apart and lets you give each one a space limit.

1. Open **Backups → Backup users → Add user**.
2. Enter a name (for example `anna-mac` or `office-pc`) and a password.
3. Optional: a **space limit** in GB for this user, or one limit for all users. Time Machine deletes its
   oldest backups by itself when the limit is reached.
- **Edit…** changes the password or the limit (from the next firmware release; not in build 12b).
- **Delete user…** (from the next firmware release) removes the user. You choose: **keep** the user's backups on the disk (default) or delete
  them as well (you have to type the name).

## 5. Mac (Time Machine)

1. On the Mac open **System Settings → General → Time Machine → Add Backup Disk**.
2. Choose **"Backups on OpenCapsule"**.
3. Sign in with the backup user's name and password.
4. Time Machine asks whether to encrypt the backup: **turn encryption on** and keep that password safe.
5. The first backup takes long (everything); later backups run every hour and only send changes.

## 6. Windows (OpenCapsule Backup app)

**Install**
1. Copy the installer `OpenCapsuleBackupSetup-x.y.z.exe` from the box's **Public** folder: in File Explorer open
   `\\OpenCapsule\Public` and sign in with your backup user (firmware 13a or newer; the box downloads the installer by
   itself a few minutes after it starts and checks its SHA-256). Or download it from the project page
   (opensource.amir.ws/opencapsule) or the GitHub **Releases**, or build it yourself (below). Check its SHA-256 checksum against the one shown on the
   download page. In PowerShell:
   ```
   Get-FileHash .\OpenCapsuleBackupSetup-x.y.z.exe
   ```
2. Run the installer. **The .exe is not code-signed** (a signing certificate costs money every year, and this is a
   free hobby project), so Windows SmartScreen shows **"Windows protected your PC"**. Click **More info → Run
   anyway** only when the checksum matched. The full source is in `windows/`: review it, or build it yourself.
   Use at your own risk.
3. A new version installs over the old one; settings and backups are kept.

**Build the app yourself (optional)**

On a Windows 10/11 PC (64-bit):
1. Install the **.NET 8 SDK** (dotnet.microsoft.com), **Inno Setup 6** (jrsoftware.org) and **Git for Windows**
   (git-scm.com).
2. Get the project with `git clone https://github.com/xeondxb/opencapsule.git`, then open **PowerShell** in the project's `windows` folder.
3. Download restic, the backup engine the app uses (BSD-2-Clause licence). The script checks the download against
   the official checksums published with restic:
   ```
   powershell -ExecutionPolicy Bypass -File tools\fetch_restic.ps1
   ```
4. Build the programs and the installer:
   ```
   powershell -ExecutionPolicy Bypass -File tools\build.ps1
   ```
   It ends with the installer's name, size and SHA-256. The installer is in `windows\out\`.
5. Install it as in the steps above. Your own build is not signed either, so SmartScreen warns the same way.

**First setup** (opens by itself after the install)
1. **Your box:** the app finds it on the network; otherwise type its address.
2. **Backup user:** the name and password from step 4.
3. **What to back up:** your user folder is preselected; add or remove folders.
4. **Recovery key:** the app shows it **once**. Save it to a file, print it or copy it, and keep it away from
   this PC. Your backups are encrypted with it: **without the recovery key nobody can open them, not even you.**
5. Accept the disclaimer and click **Set up backups**.

**Daily use**
- The tray icon shows the state: a tick when everything is fine, turning arrows while it backs up, three
  dots while it waits for the box, "!" when something needs you.
- Double-click the icon for the main window: progress, time left, the files being saved, recent backups.
- **Back up now**, **Stop backup** (stays stopped until the next scheduled time), **Pause** in the tray menu.
- **Settings:** schedule (hourly, daily, weekly), folders, what to leave out, battery, reminders.
- If the connection to the box breaks, the backup continues by itself when the box is back.

**Getting files back**
1. Main window → **Browse and restore…**
2. Choose the date on the left and the files or folders on the right.
3. **Restore to original place** (asks first; existing files are kept as "(restored)" copies) or
   **Restore to another folder…**

**Whole PC (in development)**
- An option in Settings backs up the whole Windows disk daily, for a new disk or a new PC.
- Putting a whole PC back uses a recovery USB stick that the app creates from the PC's own Windows recovery
  system. This part is still being tested; until it is released, use folder backups.

## 7. Updates and the way back

- Firmware updates are installed in the web admin (**Firmware** page). Your settings and backups are kept.
- The network-boot entry set during the install stays, so the box can always be started from a PC and the
  original firmware can be written back (see `FLASHING.md`, "Ways back").

## 8. Reset button

| Hold | What happens |
|---|---|
| less than 2 s | nothing |
| **2–9 s** | **network reset:** network and firewall settings back to the defaults. Admin password, users and backups are kept |
| **10 s or more** | **full reset:** network reset plus the admin password, SSH keys and the backup users' passwords are removed. Backups on the disk are kept; set a new admin password and new user passwords afterwards |
