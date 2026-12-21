#!/usr/bin/env python3
"""Generate assets/app.ico and x86-64 COFF resource rsrc_windows_amd64.syso."""

from io import BytesIO
from pathlib import Path
import struct
from PIL import Image, ImageDraw

ROOT = Path(__file__).resolve().parent.parent
ICO_PATH = ROOT / "assets" / "app.ico"
SYSO_PATH = ROOT / "rsrc_windows_amd64.syso"

SIZES = [16, 32, 48, 256]

# Brand teal matching the web UI favicon (#166f89) and crisp white/pale-aqua rows.
BG_COLOR = (22, 111, 137, 255)
ROW_WHITE = (255, 255, 255, 255)
ROW_SOFT = (255, 255, 255, 224)
ROW_LIGHT = (255, 255, 255, 184)
ROW_ACCENT = (182, 227, 239, 255)


def render_icon(size: int) -> Image.Image:
    # Supersample 4x for crisp anti-aliased rounded corners on small icons.
    scale = 4
    s = size * scale
    img = Image.new("RGBA", (s, s), (0, 0, 0, 0))
    draw = ImageDraw.Draw(img)

    radius = int(s * 0.25)
    draw.rounded_rectangle([0, 0, s - 1, s - 1], radius=radius, fill=BG_COLOR)

    def rrect(x0, y0, x1, y1, r, fill):
        draw.rounded_rectangle(
            [int(x0 * s / 32), int(y0 * s / 32), int(x1 * s / 32), int(y1 * s / 32)],
            radius=max(1, int(r * s / 32)),
            fill=fill,
        )

    rrect(7, 8, 25, 12, 1.5, ROW_WHITE)
    rrect(7, 14, 18, 18, 1.5, ROW_SOFT)
    rrect(20, 14, 25, 18, 1.5, ROW_ACCENT)
    rrect(7, 20, 25, 24, 1.5, ROW_LIGHT)

    return img.resize((size, size), Image.Resampling.LANCZOS)


def encode_dib_bmp(img: Image.Image) -> bytes:
    """Encode RGBA image as 32-bit bottom-up BITMAPINFOHEADER + BGRA pixels + AND mask."""
    w, h = img.size
    px = img.load()
    xor_rows = bytearray()
    for y in range(h - 1, -1, -1):
        for x in range(w):
            r, g, b, a = px[x, y]
            xor_rows.extend((b, g, r, a))

    and_stride = ((w + 31) // 32) * 4
    and_mask = bytes(and_stride * h)

    header = struct.pack(
        "<IIIHHIIIIII",
        40,              # biSize
        w,               # biWidth
        h * 2,           # biHeight (XOR + AND)
        1,               # biPlanes
        32,              # biBitCount
        0,               # biCompression (BI_RGB)
        len(xor_rows) + len(and_mask),
        0, 0, 0, 0,
    )
    return header + bytes(xor_rows) + and_mask


def encode_png(img: Image.Image) -> bytes:
    buf = BytesIO()
    img.save(buf, format="PNG")
    return buf.getvalue()


def build_ico(images: list[tuple[int, bytes]]) -> bytes:
    # ICONDIR header
    out = bytearray(struct.pack("<HHH", 0, 1, len(images)))
    offset = 6 + 16 * len(images)
    blobs = bytearray()
    for size, data in images:
        dim = 0 if size >= 256 else size
        out.extend(struct.pack("<BBBBHHII", dim, dim, 0, 0, 1, 32, len(data), offset))
        blobs.extend(data)
        offset += len(data)
    out.extend(blobs)
    return bytes(out)


def build_group_icon(images: list[tuple[int, bytes]]) -> bytes:
    out = bytearray(struct.pack("<HHH", 0, 1, len(images)))
    for idx, (size, data) in enumerate(images, start=1):
        dim = 0 if size >= 256 else size
        # GRPICONDIRENTRY ends with uint16 nID instead of uint32 imageOffset
        out.extend(struct.pack("<BBBBHHIH", dim, dim, 0, 0, 1, 32, len(data), idx))
    return bytes(out)


def pad4(buf: bytearray) -> None:
    rem = len(buf) % 4
    if rem:
        buf.extend(b"\x00" * (4 - rem))


def build_rsrc_coff_amd64(images: list[tuple[int, bytes]]) -> bytes:
    """Build a minimal valid x86-64 COFF object containing RT_ICON and RT_GROUP_ICON."""
    RT_ICON = 3
    RT_GROUP_ICON = 14

    n_icons = len(images)
    group_blob = build_group_icon(images)

    # Calculate directory offsets strictly inside .rsrc section.
    # Tree:
    #   root_dir (16 + 2*8 = 32)
    #   type_icon_dir (16 + n*8)
    #   type_grp_dir  (16 + 1*8 = 24)
    #   lang_icon_dirs: n * (16 + 1*8 = 24)
    #   lang_grp_dir: 24
    #   data_entries: (n + 1) * 16
    #   raw blobs (4-byte aligned)
    pos = 0
    root_off = pos
    pos += 16 + 2 * 8

    type_icon_off = pos
    pos += 16 + n_icons * 8

    type_grp_off = pos
    pos += 16 + 8

    lang_icon_offs = []
    for _ in range(n_icons):
        lang_icon_offs.append(pos)
        pos += 16 + 8

    lang_grp_off = pos
    pos += 16 + 8

    icon_entry_offs = []
    for _ in range(n_icons):
        icon_entry_offs.append(pos)
        pos += 16

    grp_entry_off = pos
    pos += 16

    rsrc = bytearray(pos)
    relocs: list[tuple[int, int, int]] = []  # (VirtualAddress, SymbolTableIndex, Type)

    def write_dir(off: int, id_entries: list[tuple[int, int, bool]]) -> None:
        struct.pack_into("<IIHHHH", rsrc, off, 0, 0, 0, 0, 0, len(id_entries))
        for i, (entry_id, target_off, is_subdir) in enumerate(id_entries):
            flag = 0x80000000 if is_subdir else 0
            struct.pack_into("<II", rsrc, off + 16 + i * 8, entry_id, target_off | flag)

    write_dir(root_off, [
        (RT_ICON, type_icon_off, True),
        (RT_GROUP_ICON, type_grp_off, True),
    ])
    write_dir(type_icon_off, [
        (idx + 1, lang_icon_offs[idx], True) for idx in range(n_icons)
    ])
    write_dir(type_grp_off, [
        (1, lang_grp_off, True),
    ])
    for idx in range(n_icons):
        write_dir(lang_icon_offs[idx], [(0x0000, icon_entry_offs[idx], False)])
    write_dir(lang_grp_off, [(0x0000, grp_entry_off, False)])

    IMAGE_REL_AMD64_ADDR32NB = 3

    for idx, (_, blob) in enumerate(images):
        pad4(rsrc)
        data_off = len(rsrc)
        rsrc.extend(blob)
        entry_off = icon_entry_offs[idx]
        struct.pack_into("<IIII", rsrc, entry_off, data_off, len(blob), 0, 0)
        relocs.append((entry_off, 0, IMAGE_REL_AMD64_ADDR32NB))

    pad4(rsrc)
    grp_data_off = len(rsrc)
    rsrc.extend(group_blob)
    struct.pack_into("<IIII", rsrc, grp_entry_off, grp_data_off, len(group_blob), 0, 0)
    relocs.append((grp_entry_off, 0, IMAGE_REL_AMD64_ADDR32NB))

    pad4(rsrc)

    # Assemble COFF file
    header_size = 20
    sec_hdr_size = 40
    raw_ptr = header_size + sec_hdr_size
    reloc_ptr = raw_ptr + len(rsrc)
    symtab_ptr = reloc_ptr + len(relocs) * 10

    coff_hdr = struct.pack(
        "<HHIIIHH",
        0x8664,       # Machine: AMD64
        1,            # NumberOfSections
        0,            # TimeDateStamp
        symtab_ptr,   # PointerToSymbolTable
        1,            # NumberOfSymbols
        0,            # SizeOfOptionalHeader
        0,            # Characteristics
    )
    sec_hdr = struct.pack(
        "<8sIIIIIIHHI",
        b".rsrc\x00\x00\x00",
        len(rsrc),    # VirtualSize (0 is also fine; size matches)
        0,            # VirtualAddress
        len(rsrc),    # SizeOfRawData
        raw_ptr,      # PointerToRawData
        reloc_ptr,    # PointerToRelocations
        0,            # PointerToLinenumbers
        len(relocs),  # NumberOfRelocations
        0,            # NumberOfLinenumbers
        0x40000040,   # IMAGE_SCN_CNT_INITIALIZED_DATA | IMAGE_SCN_MEM_READ
    )

    reloc_bytes = bytearray()
    for va, sym_idx, rtype in relocs:
        reloc_bytes.extend(struct.pack("<IIH", va, sym_idx, rtype))

    # Single static section symbol ".rsrc"
    sym_bytes = struct.pack("<8sIHHBB", b".rsrc\x00\x00\x00", 0, 1, 0, 3, 0)
    strtab = struct.pack("<I", 4)

    return coff_hdr + sec_hdr + bytes(rsrc) + bytes(reloc_bytes) + sym_bytes + strtab


def main() -> None:
    ICO_PATH.parent.mkdir(parents=True, exist_ok=True)
    images: list[tuple[int, bytes]] = []
    for size in SIZES:
        img = render_icon(size)
        data = encode_png(img) if size >= 256 else encode_dib_bmp(img)
        images.append((size, data))

    ICO_PATH.write_bytes(build_ico(images))
    SYSO_PATH.write_bytes(build_rsrc_coff_amd64(images))
    print(f"Generated {ICO_PATH} ({ICO_PATH.stat().st_size} bytes)")
    print(f"Generated {SYSO_PATH} ({SYSO_PATH.stat().st_size} bytes)")


if __name__ == "__main__":
    main()
