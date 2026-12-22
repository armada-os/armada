#!/usr/bin/env python3
"""Pack DTBs into an Android dt_table image (AOSP mkdtimg format) for U-Boot's
`dtimg` command, the way switchroot's nx-plat.dtimg is built:

    mkdtimg.py OUT PAGE_SIZE DTB:ID[:REV] ...

boot.scr picks the entry by index (= hekate's SKU: 0 Odin, 1 Odin B01 (Iowa),
2 Vali (Lite), 3 Fric (OLED)) and checks its id/rev, so order matters.
"""
import struct
import sys

DT_TABLE_MAGIC = 0xD7B7AB1E
HEADER = struct.Struct(">8I")   # magic total_size header_size entry_size count entries_offset page_size version
ENTRY = struct.Struct(">8I")    # dt_size dt_offset id rev custom[4]


def main():
    out, page_size, specs = sys.argv[1], int(sys.argv[2], 0), sys.argv[3:]
    blobs, entries = [], []
    for spec in specs:
        path, ident, *rest = spec.split(":")
        rev = int(rest[0], 0) if rest else 0
        data = open(path, "rb").read()
        if data[:4] != b"\xd0\x0d\xfe\xed":
            sys.exit(f"{path}: not a flattened device tree")
        blobs.append(data)
        entries.append((int(ident, 0), rev))

    offset = HEADER.size + ENTRY.size * len(blobs)
    table, payload = [], b""
    for data, (ident, rev) in zip(blobs, entries):
        table.append(ENTRY.pack(len(data), offset + len(payload), ident, rev, 0, 0, 0, 0))
        payload += data
    total = offset + len(payload)
    image = HEADER.pack(DT_TABLE_MAGIC, total, HEADER.size, ENTRY.size, len(blobs),
                        HEADER.size, page_size, 0) + b"".join(table) + payload
    with open(out, "wb") as f:
        f.write(image)
    print(f"{out}: {len(blobs)} DTBs, {total} bytes")


if __name__ == "__main__":
    main()
