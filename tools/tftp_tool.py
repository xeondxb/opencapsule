#!/usr/bin/env python3
"""OpenCapsule TFTP server: hands the RAM image to the A1470 tower during network boot
(docs/FLASHING.md steps 2 and 6). Works on Windows, macOS and Linux.

It serves exactly ONE file, under the name the box asks for (a1470.bin), and nothing else.
Nobody can upload anything. Every request and the transfer progress are printed, so you can
see when the box fetched the image.

  python3 tools/tftp_tool.py --file opencapsule-a1470-initramfs.bin
      Serves the file as a1470.bin on 10.0.1.2, port 69. Stop it with Ctrl-C.

Port 69 needs administrator rights: on macOS and Linux start it with sudo; on Windows run the
terminal as administrator. Allow it through the firewall for the network cable only.
The PC's cable adapter must have the address 10.0.1.2 first (FLASHING.md step 2).

RFC 1350, octet mode; the blksize option (RFC 2348) if asked; the bootloader uses 512-byte blocks.
Needs Python 3.8 or newer, nothing else. Licence: GPL-2.0-only, like the rest of the project (see LICENSE).
"""
from __future__ import annotations

import argparse
import hashlib
import os
import socket
import struct
import sys
import threading
import time

RRQ, WRQ, DATA, ACK, ERROR, OACK = 1, 2, 3, 4, 5, 6


def log(msg: str) -> None:
    print(f"{time.strftime('%H:%M:%S')} {msg}", flush=True)


def send_file(client, data: bytes, blksize: int, options: dict, bind_ip: str) -> None:
    s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
    s.bind((bind_ip, 0))
    s.settimeout(1.0)
    total_blocks = len(data) // blksize + 1          # last block is short (may be empty)
    t0 = time.time()
    try:
        if options:                                  # option acknowledgement, wait for ACK 0
            oack = struct.pack("!H", OACK) + b"".join(k.encode() + b"\0" + str(v).encode() + b"\0" for k, v in options.items())
            if not exchange(s, client, oack, 0):
                log(f"{client}: no ACK for OACK, giving up"); return
        block = 1
        while block <= total_blocks:
            chunk = data[(block - 1) * blksize: block * blksize]
            pkt = struct.pack("!HH", DATA, block & 0xFFFF) + chunk
            if not exchange(s, client, pkt, block & 0xFFFF):
                log(f"{client}: transfer aborted at block {block}/{total_blocks}"); return
            if block % 2000 == 0:
                log(f"{client}: {block * blksize // 1024} KiB sent")
            block += 1
        dt = time.time() - t0
        log(f"{client}: DONE, {len(data)} bytes in {dt:.1f} s")
    finally:
        s.close()


def exchange(s, client, pkt: bytes, want_ack: int, tries: int = 8) -> bool:
    for _ in range(tries):
        s.sendto(pkt, client)
        deadline = time.time() + 1.0
        while time.time() < deadline:
            try:
                resp, addr = s.recvfrom(1024)
            except socket.timeout:
                break
            if addr != client or len(resp) < 4:
                continue
            op, num = struct.unpack("!HH", resp[:4])
            if op == ACK and num == want_ack:
                return True
            if op == ERROR:
                log(f"{client}: client error {num}: {resp[4:].rstrip(b'\0').decode(errors='replace')}")
                return False
    return False


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--bind", default="10.0.1.2", help="the PC address on the cable (default 10.0.1.2)")
    ap.add_argument("--port", type=int, default=69)
    ap.add_argument("--name", default="a1470.bin")
    ap.add_argument("--file", required=True, help="the RAM image, opencapsule-a1470-initramfs.bin")
    ap.add_argument("--stop-file", help=argparse.SUPPRESS)
    a = ap.parse_args()
    data = open(a.file, "rb").read()
    log(f"serving {a.file} as '{a.name}' ({len(data)} bytes, sha256 {hashlib.sha256(data).hexdigest()[:16]}) on {a.bind}:{a.port}")
    srv = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
    srv.bind((a.bind, a.port))
    srv.settimeout(1.0)
    while True:
        if a.stop_file and os.path.exists(a.stop_file):
            log("stop file found, exiting"); return 0
        try:
            pkt, client = srv.recvfrom(2048)
        except socket.timeout:
            continue
        except KeyboardInterrupt:
            return 0
        if len(pkt) < 4:
            continue
        op = struct.unpack("!H", pkt[:2])[0]
        parts = pkt[2:].split(b"\0")
        name = parts[0].decode(errors="replace") if parts else ""
        mode = parts[1].decode(errors="replace").lower() if len(parts) > 1 else ""
        if op == WRQ:
            log(f"{client}: WRITE request for '{name}' refused")
            srv.sendto(struct.pack("!HH", ERROR, 2) + b"read-only server\0", client); continue
        if op != RRQ:
            continue
        log(f"{client}: read request '{name}' mode {mode}")
        if name.lstrip("/") != a.name or mode != "octet":
            log(f"{client}: refused (only '{a.name}' in octet mode)")
            srv.sendto(struct.pack("!HH", ERROR, 1) + b"file not found\0", client); continue
        opts, blksize = {}, 512
        raw = [p.decode(errors="replace") for p in parts[2:] if p]
        for k, v in zip(raw[0::2], raw[1::2]):
            if k.lower() == "blksize" and v.isdigit():
                blksize = max(8, min(int(v), 1468)); opts["blksize"] = blksize
            elif k.lower() == "tsize":
                opts["tsize"] = len(data)
        threading.Thread(target=send_file, args=(client, data, blksize, opts, a.bind), daemon=True).start()


if __name__ == "__main__":
    sys.exit(main())
