#!/usr/bin/env python3
"""OpenCapsule ACP tool: switch on the maintenance login (SSH) on the A1470 tower's
original firmware, as in docs/FLASHING.md step 3.

Use only on a device you own. These tools talk to your own box using its own admin password, through
settings the device already provides. They do not crack, bypass or remove any lock, encryption or copy
protection, and they contain no code or firmware from the original manufacturer. They change settings on
your device. Use them only if you understand the risk, and only on hardware you own or are allowed to modify.

ACP is the box's own setup protocol (TCP port 5009). This client was written for the
project from the public protocol description in airpyrt-tools (MIT licence); no code was copied.

  python3 tools/acp_tool.py --host 10.0.1.1 --setup-window probe
      Read only. Checks that the box answers and shows its name and firmware version.
  python3 tools/acp_tool.py --host 10.0.1.1 --setup-window --yes set-password
      Sets your new admin password (asked twice, 8 to 32 characters), then restarts the box.
  python3 tools/acp_tool.py --host 10.0.1.1 get dbug
      Read only. 0x3000 means the maintenance login is on.
  python3 tools/acp_tool.py --host 10.0.1.1 --yes enable-ssh
      Switches the maintenance login on, then restarts the box (about 2 minutes).
  python3 tools/acp_tool.py --host 10.0.1.1 --yes disable-ssh
      Switches it off again, then restarts the box.

--setup-window signs in with the password `public`, which the box accepts for 5 minutes after
a short press (about 2 seconds) on the reset button. Without it, the tool asks for your admin
password. Passwords are never written to a file. Commands that change the box need --yes.

ACP only lightly scrambles the password: use this tool on the direct cable to the box only.
Needs Python 3.8 or newer, nothing else. Licence: GPL-2.0-only, like the rest of the project (see LICENSE).
"""
from __future__ import annotations

import argparse
import getpass
import socket
import struct
import sys
import zlib

PORT = 5009
MAGIC = b"acpp"
VERSION = 0x00030001
REPLY_VERSIONS = {0x00000001, 0x00030000, 0x00030001}
STATIC_KEY = bytes.fromhex("5b6faf5d9d5b0e1351f2da1de7e8d673")
CMD_GETPROP = 0x14
CMD_SETPROP = 0x15

HEADER = struct.Struct("!4s8i12x32s48x")   # 128 bytes
ELEMENT = struct.Struct("!4s2I")            # name, flags, size (12 bytes)


class ACPError(RuntimeError):
    pass


def _i32(v: int) -> int:
    v &= 0xFFFFFFFF
    return v - 0x100000000 if v >= 0x80000000 else v


def _adler(data: bytes) -> int:
    return _i32(zlib.adler32(data))


def _key_field(password: str) -> bytes:
    pw = password.encode("utf-8")[:32].ljust(32, b"\0")
    return bytes(((i + 0x55) & 0xFF) ^ STATIC_KEY[i % 16] ^ pw[i] for i in range(32))


def _header(command: int, password: str, body: bytes, flags: int) -> bytes:
    fields = [MAGIC, VERSION, 0, _adler(body), len(body), flags, 0, command, 0, _key_field(password)]
    fields[2] = _adler(HEADER.pack(*fields))
    return HEADER.pack(*fields)


def _element(name: str, value: bytes) -> bytes:
    raw = name.encode("ascii")
    if len(raw) != 4:
        raise ACPError(f"property names are 4 characters: {name!r}")
    return ELEMENT.pack(raw, 0, len(value)) + value


def _recv(sock: socket.socket, n: int) -> bytes:
    buf = b""
    while len(buf) < n:
        chunk = sock.recv(n - len(buf))
        if not chunk:
            raise ACPError("device closed the connection")
        buf += chunk
    return buf


def _parse_elements(body: bytes) -> list[tuple[str, int, bytes]]:
    out, off = [], 0
    while off + ELEMENT.size <= len(body):
        raw, flags, size = ELEMENT.unpack_from(body, off)
        off += ELEMENT.size
        out.append((raw.decode("ascii", "replace"), flags, body[off:off + size]))
        off += size
    return out


def _request(host: str, password: str, command: int, body: bytes, flags: int, timeout: float):
    with socket.create_connection((host, PORT), timeout=timeout) as sock:
        sock.settimeout(timeout)
        sock.sendall(_header(command, password, body, flags) + body)
        magic, version, hsum, bsum, bsize, _f, _u, rcmd, err, key = HEADER.unpack(_recv(sock, HEADER.size))
        if magic != MAGIC or version not in REPLY_VERSIONS:
            raise ACPError(f"unexpected reply (magic {magic!r}, version {version:#x})")
        if hsum != _adler(HEADER.pack(magic, version, 0, bsum, bsize, _f, _u, rcmd, err, key)):
            raise ACPError("reply header checksum mismatch")
        if rcmd != command:
            raise ACPError(f"reply is for command {rcmd:#x}, expected {command:#x}")
        if err != 0:
            raise ACPError(f"device refused the request, error {_i32(err):#x} (wrong password?)")
        if bsize > 0:
            rbody = _recv(sock, bsize)
            if _adler(rbody) != bsum:
                raise ACPError("reply body checksum mismatch")
            elements = _parse_elements(rbody)
        else:  # streamed: one element follows the header
            raw, eflags, size = ELEMENT.unpack(_recv(sock, ELEMENT.size))
            elements = [(raw.decode("ascii", "replace"), eflags, _recv(sock, size))]
    for name, eflags, data in elements:
        if eflags & 1:
            code = struct.unpack(">i", data)[0] if len(data) == 4 else None
            raise ACPError(f"property {name!r} failed" + (f", error {code:#x}" if code is not None else ""))
    return elements


def get_property(host: str, password: str, name: str, timeout: float = 15.0) -> bytes:
    elements = _request(host, password, CMD_GETPROP, _element(name, b"\0\0\0\0"), 4, timeout)
    for ename, _f, data in elements:
        if ename == name:
            return data
    raise ACPError(f"reply did not contain {name!r}")


def set_property_int(host: str, password: str, name: str, value: int, timeout: float = 25.0) -> None:
    _request(host, password, CMD_SETPROP, _element(name, struct.pack(">I", value)), 0, timeout)


def set_property_bytes(host: str, password: str, name: str, value: bytes, timeout: float = 25.0) -> None:
    _request(host, password, CMD_SETPROP, _element(name, value), 0, timeout)


def _show(data: bytes) -> str:
    if len(data) == 4:
        return f"{struct.unpack('>I', data)[0]:#x}"
    text = data.rstrip(b"\0")
    if text and all(32 <= b < 127 for b in text):
        return text.decode("ascii")
    return data.hex()


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--host", required=True, help="the box's address, for example 10.0.1.1")
    ap.add_argument("--setup-window", action="store_true",
                    help="sign in with 'public' (5 minutes after a short reset-button press)")
    ap.add_argument("--yes", action="store_true", help="confirm a command that changes the box")
    sub = ap.add_subparsers(dest="cmd", required=True)
    sub.add_parser("probe", help="read only: name, firmware, login state")
    g = sub.add_parser("get", help="read only: one property")
    g.add_argument("name")
    for c in ("set-password", "enable-ssh", "disable-ssh", "reboot"):
        sub.add_parser(c)
    args = ap.parse_args()

    if args.cmd in ("set-password", "enable-ssh", "disable-ssh", "reboot") and not args.yes:
        print(f"'{args.cmd}' changes the box. Read the guide, then run it again with --yes.")
        return 2
    password = "public" if args.setup_window else getpass.getpass("Admin password of the box: ")

    try:
        if args.cmd == "probe":
            for prop, label in (("syNm", "name"), ("syVs", "firmware"), ("dbug", "login")):
                try:
                    print(f"{label:9} {_show(get_property(args.host, password, prop))}")
                except ACPError as e:
                    print(f"{label:9} (not readable: {e})")
        elif args.cmd == "get":
            print(_show(get_property(args.host, password, args.name)))
        elif args.cmd == "set-password":
            new = getpass.getpass("New admin password (8 to 32 characters): ")
            if new != getpass.getpass("Type it again: "):
                print("The two passwords are not the same. Nothing was changed.", file=sys.stderr)
                return 2
            if not 8 <= len(new) <= 32 or not new.isascii():
                print("The password must be 8 to 32 plain characters (letters, digits, signs). Nothing was changed.",
                      file=sys.stderr)
                return 2
            set_property_bytes(args.host, password, "syPW", new.encode("ascii"))
            print("Password set. Restarting the box...")
            set_property_int(args.host, new, "acRB", 0)      # the new password is valid at once
            print("The box restarts. Wait about 2 minutes, then sign in with the new password.")
        elif args.cmd in ("enable-ssh", "disable-ssh"):
            value = 0x3000 if args.cmd == "enable-ssh" else 0
            set_property_int(args.host, password, "dbug", value)
            print(f"Maintenance login {'on' if value else 'off'} (dbug = {value:#x}). Restarting the box...")
            set_property_int(args.host, password, "acRB", 0)
            print("The box restarts. Wait about 2 minutes" + (", then SSH (port 22) answers." if value else "."))
        elif args.cmd == "reboot":
            set_property_int(args.host, password, "acRB", 0)
            print("The box restarts (about 2 minutes).")
    except (ACPError, OSError) as e:
        print(f"error: {e}", file=sys.stderr)
        print("If the box was just reset, wait a moment and try again (for up to 3 minutes).", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
