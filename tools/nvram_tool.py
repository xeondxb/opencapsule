#!/usr/bin/env python3
"""OpenCapsule NVRAM tool: read, check and change the network-boot setting in the
A1470 tower's NVRAM block (the 64 KiB "FLSH" block at chip offset 0x80000).

Use only on a device you own. These tools talk to your own box using its own admin password, through
settings the device already provides. They do not crack, bypass or remove any lock, encryption or copy
protection, and they contain no code or firmware from the original manufacturer. They change settings on
your device. Use them only if you understand the risk, and only on hardware you own or are allowed to modify.

It follows the rules in docs/FLASHING.md, Appendix B, and changes nothing but `boot_config`.
It only reads and writes files on your PC. It never talks to the box.

  python3 tools/nvram_tool.py check  nvram_orig.bin
      Checks the block (size, FLSH, checksum) and lists its settings. Values that identify
      your unit (MAC addresses, serial numbers) are hidden in the output.

  python3 tools/nvram_tool.py set-boot nvram_orig.bin nvram_new.bin
      Writes nvram_new.bin: the same block with only boot_config changed to the network-boot
      value from FLASHING.md step 5.1. Then checks the result again, by itself.

  python3 tools/nvram_tool.py compare nvram_orig.bin nvram_new.bin
      Shows what differs between two blocks. For a correct new block, the only changed
      setting is boot_config.

Needs Python 3.8 or newer, nothing else. Licence: GPL-2.0-only, like the rest of the project (see LICENSE).
"""
import struct
import sys
from pathlib import Path

BLOCK = 0x10000                  # one 64 KiB flash sector
MAX_BOOT_CONFIG = 0x1FC          # the bootloader ignores a boot_config this long or longer
NETBOOT = ("ifconfig eth0 -addr=10.0.1.1 -mask=255.255.255.0;"
           "boot -tftp -raw -addr=0x8C000000 -max=0xE00000 10.0.1.2:a1470.bin;"
           "airboot auto")
HIDE = ("macaddr", "ethaddr", "serial", "boardnum", "sn", "mac")


def _table():
    """Broadcom hndcrc8 table: reflected, polynomial 0xAB (Appendix B)."""
    t = []
    for i in range(256):
        c = i
        for _ in range(8):
            c = (c >> 1) ^ 0xAB if c & 1 else c >> 1
        t.append(c)
    return bytes(t)


TABLE = _table()
assert TABLE[:4] == bytes([0x00, 0xF7, 0xB9, 0x4E]), "checksum table is wrong"


def crc8(data, crc=0xFF):
    for b in data:
        crc = TABLE[(crc ^ b) & 0xFF]
    return crc


def block_crc(header20, area):
    """Checksum over header bytes 9..19, then the settings area."""
    return crc8(area, crc8(bytes(header20[9:20])))


class BadBlock(Exception):
    pass


def parse(buf):
    if len(buf) != BLOCK:
        raise BadBlock(f"the file has {len(buf)} bytes, a block has exactly {BLOCK} (65,536)")
    magic, length, cvi, refresh, ncdl = struct.unpack("<4sIIII", buf[:20])
    if magic != b"FLSH":
        raise BadBlock(f"the block does not start with FLSH (it starts with {magic!r})")
    if not 20 < length <= BLOCK:
        raise BadBlock(f"the length field {length:#x} is not possible")
    area = buf[20:length]
    items = []
    for raw in area.split(b"\0"):
        if raw:
            key, _, value = raw.partition(b"=")
            items.append((key.decode("latin1"), value.decode("latin1")))
    crc_ok = block_crc(buf[:20], area) == (cvi & 0xFF)
    return dict(len=length, cvi=cvi, refresh=refresh, ncdl=ncdl, items=items, area=area, crc_ok=crc_ok)


def _shown(key, value):
    return "(hidden)" if any(h in key.lower() for h in HIDE) else value


def build(orig, key, value):
    """Rules 1-6 of Appendix B: change one setting, keep everything else."""
    p = parse(orig)
    if not p["crc_ok"]:
        raise BadBlock("the original block's checksum is not valid: change nothing")
    if key not in [k for k, _ in p["items"]]:
        raise BadBlock(f"{key} is not in the original block: change nothing")
    if len(value.encode("latin1")) >= MAX_BOOT_CONFIG:
        raise BadBlock("the new value is too long for the bootloader")
    items = [(k, value if k == key else v) for k, v in p["items"]]
    area = b"".join(f"{k}={v}".encode("latin1") + b"\0" for k, v in items) + b"\0"
    area += b"\0" * (-(20 + len(area)) % 4)                     # len is a multiple of 4
    new_len = 20 + len(area)
    header = bytearray(orig[:20])
    struct.pack_into("<I", header, 4, new_len)
    cvi = p["cvi"] & 0xFFFFFF00                                 # bytes 9-11 kept
    struct.pack_into("<I", header, 8, cvi)
    struct.pack_into("<I", header, 8, cvi | block_crc(header, area))
    out = bytes(header) + area
    if new_len < p["len"]:                                      # rule 4
        fill = orig[p["len"]] if p["len"] < BLOCK else 0xFF
        out += bytes([fill]) * (p["len"] - new_len)
    out += orig[len(out):]                                      # rule 5
    if len(out) != BLOCK:
        raise BadBlock("the result is not 65,536 bytes")
    verify(orig, out, key)                                      # rule 6
    return out


def verify(orig, new, key="boot_config"):
    a, b = parse(orig), parse(new)
    if not b["crc_ok"]:
        raise BadBlock("the new block's checksum is not valid")
    if [k for k, _ in a["items"]] != [k for k, _ in b["items"]]:
        raise BadBlock("the settings or their order changed")
    changed = [k for (k, v), (_, w) in zip(a["items"], b["items"]) if v != w]
    if changed not in ([key], []):
        raise BadBlock(f"more than {key} changed: {', '.join(changed)}")
    for f in ("refresh", "ncdl"):
        if a[f] != b[f]:
            raise BadBlock(f"header field {f} changed")
    end = max(a["len"], b["len"])
    if orig[end:] != new[end:]:
        raise BadBlock("bytes after the settings area changed")


def cmd_check(path):
    buf = Path(path).read_bytes()
    p = parse(buf)
    print(f"{path}: {len(buf)} bytes, starts with FLSH, length {p['len']:#x}, "
          f"checksum {'OK' if p['crc_ok'] else 'NOT OK'}, {len(p['items'])} settings")
    boot = dict(p["items"]).get("boot_config")
    for k, v in p["items"]:
        print(f"  {k}={_shown(k, v)}")
    print()
    if boot is None:
        print("boot_config: not in this block. Stop: this guide does not fit this box.")
    elif boot == NETBOOT:
        print("boot_config: already the network-boot value. You can skip step 5.")
    else:
        print(f"boot_config now: {boot}")
    return 0 if p["crc_ok"] else 1


def cmd_set_boot(src, dst):
    orig = Path(src).read_bytes()
    out = build(orig, "boot_config", NETBOOT)
    if Path(dst).exists():
        raise SystemExit(f"{dst} already exists: choose another name, nothing was written")
    Path(dst).write_bytes(out)
    print(f"wrote {dst}: 65,536 bytes, checksum OK, only boot_config changed")
    print(f"new boot_config: {NETBOOT}")
    return 0


def cmd_compare(a, b):
    A, B = Path(a).read_bytes(), Path(b).read_bytes()
    pa, pb = parse(A), parse(B)
    print(f"{a}: checksum {'OK' if pa['crc_ok'] else 'NOT OK'}")
    print(f"{b}: checksum {'OK' if pb['crc_ok'] else 'NOT OK'}")
    if [k for k, _ in pa["items"]] != [k for k, _ in pb["items"]]:
        print("the settings or their order differ")
    da, db = dict(pa["items"]), dict(pb["items"])
    for k in [k for k, _ in pa["items"]] + [k for k in db if k not in da]:
        if da.get(k) != db.get(k):
            print(f"changed: {k}")
            if k == "boot_config":
                print(f"  before: {da.get(k)}\n  after:  {db.get(k)}")
    try:
        verify(A, B)
        print("result: only boot_config differs. This block follows the rules.")
        return 0
    except BadBlock as e:
        print(f"result: NOT OK, {e}. Do not write it.")
        return 1


def main(argv):
    try:
        if len(argv) == 2 and argv[0] == "check":
            return cmd_check(argv[1])
        if len(argv) == 3 and argv[0] == "set-boot":
            return cmd_set_boot(argv[1], argv[2])
        if len(argv) == 3 and argv[0] == "compare":
            return cmd_compare(argv[1], argv[2])
    except (BadBlock, OSError) as e:
        print(f"error: {e}", file=sys.stderr)
        return 1
    print(__doc__)
    return 2


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
