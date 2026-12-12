"""Reading and writing the images that travel along the lines of a workflow: FITS files.

An image in memory is a float32 array of shape (channels, height, width), 1 or 3 channels, values in [0, 1],
row 0 at the top of the picture. A file says which way up it is stored with ROWORDER; one that does not say
is taken to be stored from the top, as cameras' own software writes it. Siril itself shows every file as if it
were stored from the bottom (sirilcli.py, "Which way up"), so nothing here goes by what Siril shows.

A file may be tile-compressed (docs/engine.md, "Compact image files"): an empty primary header and the image in
the first extension, a table of compressed rows. Everything here reads both kinds alike, as Siril and astropy
do; `compact` makes one of the other.
"""

import hashlib
import os

import numpy as np
from astropy.io import fits

# what describes the layout of the data, which a file written here says anew
STRUCTURAL = (
    "SIMPLE", "BITPIX", "NAXIS", "NAXIS1", "NAXIS2", "NAXIS3", "EXTEND", "BZERO", "BSCALE",
    "DATAMIN", "DATAMAX", "MIPS-HI", "MIPS-LO", "MIPS-FHI", "MIPS-FLO", "PCOUNT", "GCOUNT",
)  # fmt: skip
# what a compact file says of its own identity (`compact`), which no other file goes on with
SEAL = ("SBPLAIN", "SBCHECK")
# what describes how the data are stored: what a file of the same image stored the other way says anew
LAYOUT = ("SIMPLE", "BITPIX", "NAXIS", "NAXIS1", "NAXIS2", "NAXIS3", "EXTEND", "BZERO", "BSCALE", "PCOUNT", "GCOUNT")


def bottom_up(header):
    """Whether the file's first row is the bottom of the picture."""
    return str(header.get("ROWORDER", "")).strip().upper() == "BOTTOM-UP"


def image_header(path):
    """The header of the image in the FITS file at `path`: the first header that describes one (of a compact
    file, the extension's, as astropy gives it: without the cards of the compression), else the first."""
    with fits.open(path) as hdus:
        hdu = next((h for h in hdus if int(h.header.get("NAXIS", 0)) >= 2), hdus[0])
        return hdu.header.copy()


def bottom_up_file(path):
    """Whether the file at `path` says it is stored from the bottom row."""
    try:
        return bottom_up(image_header(path))
    except Exception:
        return False


# Siril takes a float image to be in camera units when a sample of it is above this, and divides it by 65535
# (tried with Siril 1.4.4: a file whose largest sample is 10 is read as it is, one whose largest is 10.1 is
# divided; every sample counts, wherever it is, DATAMAX does not, and what is no number is left out)
CAMERA_UNITS_ABOVE = 10.0


def _normalized(data, header):
    kind = data.dtype.kind
    if kind == "f":
        values = np.asarray(data, dtype=np.float32)
        # (what is no number, or infinite, is 0, as server/src/engine/pixels/fits.ts reads it: one such sample, a
        # division by an empty flat, is not to make the image one in camera units)
        if not np.isfinite(values).all():
            values = np.where(np.isfinite(values), values, np.float32(0))
        # (a float file in camera units, as Siril takes one: CAMERA_UNITS_ABOVE)
        if values.size and float(np.max(values)) > CAMERA_UNITS_ABOVE:
            values = values / np.float32(65535.0)
        return values
    bits = abs(int(header.get("BITPIX", 16)))
    top = {8: 255.0, 16: 65535.0, 32: 4294967295.0}.get(bits, 65535.0)
    values = np.asarray(data, dtype=np.float32)
    if kind == "i" and bits == 16 and float(values.min(initial=0)) < 0:
        values = values + np.float32(32768.0)  # signed 16 bits with no BZERO
    return values / np.float32(top)


FITS_ENDINGS = (".fit", ".fits", ".fts")


def read_picture(path):
    """A JPEG, PNG or TIFF as an image: what a step that writes one gives, for a picture of it to be made. 8 or 16
    bits a sample, grey or colour, from the top; it has no header."""
    from PIL import Image

    with Image.open(path) as picture:
        deep = picture.mode in ("I;16", "I;16L", "I;16B", "I")
        data = np.asarray(picture if deep or picture.mode in ("L", "RGB") else picture.convert("RGB"))
    values = data.astype(np.float32) / np.float32(65535.0 if data.dtype != np.uint8 else 255.0)
    values = values[np.newaxis, :, :] if values.ndim == 2 else np.moveaxis(values[:, :, :3], 2, 0)
    return np.ascontiguousarray(values, dtype=np.float32), fits.Header()


PICTURE_ENDINGS = (".jpg", ".jpeg", ".png")


def is_picture(path):
    """Whether the file is a JPEG or a PNG: a picture of 8 or 16 bits a sample."""
    return str(path).lower().endswith(PICTURE_ENDINGS)


def write_picture_as_fits(source, target):
    """The JPEG or PNG at `source` as a FITS file of 32-bit floats from 0 to 1 at `target`, which says that its
    first row is the top of the picture."""
    values, header = read_picture(source)
    header["ROWORDER"] = "TOP-DOWN"
    write(target, values, header)


def read(path):
    """The image in `path`: (values, header). Values as described at the top; NaN and infinity become 0."""
    if not str(path).lower().endswith(FITS_ENDINGS):
        return read_picture(path)
    with fits.open(path, memmap=False) as hdus:
        hdu = next((h for h in hdus if h.data is not None and getattr(h.data, "ndim", 0) >= 2), None)
        if hdu is None:
            raise ValueError(f"{path} holds no image")
        header = hdu.header.copy()
        values = _normalized(hdu.data, header)
    if values.ndim == 2:
        values = values[np.newaxis, :, :]
    elif values.ndim == 3:
        if values.shape[0] not in (1, 3) and values.shape[2] in (1, 3):
            values = np.moveaxis(values, 2, 0)
        if values.shape[0] > 3:
            values = values[:3]
        elif values.shape[0] == 2:
            values = values[:1]
    else:
        raise ValueError(f"{path} is not an image of 2 or 3 dimensions")
    values = np.nan_to_num(values, nan=0.0, posinf=1.0, neginf=0.0)
    if bottom_up(header):
        values = values[:, ::-1, :]
    return np.ascontiguousarray(values, dtype=np.float32), header


def shape(path):
    """(channels, height, width) of the image in `path`, read from its header alone."""
    header = image_header(path)
    channels = int(header.get("NAXIS3", 1)) if int(header.get("NAXIS", 2)) >= 3 else 1
    return min(3, channels), int(header["NAXIS2"]), int(header["NAXIS1"])


def carried(header):
    """What of a header goes with an image made from the one it described: all but the layout of the data."""
    result = fits.Header()
    if header is None:
        return result
    for card in header.cards:
        if card.keyword in STRUCTURAL or card.keyword in SEAL or card.keyword in ("", "END"):
            continue
        try:
            result.append(card, end=True)
        except Exception:  # a card astropy will not take as it is
            continue
    return result


def write(path, values, header=None, history=None):
    """Writes an image as 32-bit floats. `header` is the header of the image it was made from, if any."""
    values = np.asarray(values, dtype=np.float32)
    if values.ndim == 2:
        values = values[np.newaxis, :, :]
    out = carried(header)
    if header is not None and bottom_up(header):
        values = values[:, ::-1, :]
    data = values[0] if values.shape[0] == 1 else values
    if history:
        out["HISTORY"] = history
    hdu = fits.PrimaryHDU(np.ascontiguousarray(data, dtype=">f4"), header=out)
    hdu.writeto(path, overwrite=True, output_verify="silentfix+ignore")


BLOCK = 2880
CARD = 80
# a header longer than this is not looked into (files.ts, LONGEST_FITS_HEADER)
LONGEST_HEADER = 4 << 20


def _header_at(file, start):
    """The header that begins at `start`: (its cards before END, where the block after END begins), or None
    where no header ends there."""
    cards = []
    position = start
    while position - start < LONGEST_HEADER:
        file.seek(position)
        block = file.read(BLOCK)
        if len(block) < BLOCK:
            return None
        for at in range(0, BLOCK, CARD):
            card = block[at : at + CARD]
            if card[:8].rstrip() == b"END":
                return cards, position + BLOCK
            cards.append(card)
        position += BLOCK
    return None


def _raw_value(cards, name):
    """The value of a card as it is written (a string without its quotes), or None."""
    key = name.encode("ascii").ljust(8)
    for card in cards:
        if card[:8] == key and card[8:10] == b"= ":
            text = card[10:].decode("latin-1")
            if text.lstrip().startswith("'"):
                text = text.lstrip()[1:]
                return text[: text.find("'")].rstrip() if "'" in text else text.rstrip()
            return text.split("/")[0].strip()
    return None


def _headers(file):
    """The headers of a FITS file as files.ts reads them for its identity: [(cards, start, end)], the primary
    header, and of a compact file the extension's after it; None if the file is no FITS file."""
    file.seek(0)
    if file.read(9) != b"SIMPLE  =":
        return None
    primary = _header_at(file, 0)
    if primary is None:
        return None
    headers = [(primary[0], 0, primary[1])]
    if _raw_value(primary[0], "NAXIS") == "0":
        extension = _header_at(file, primary[1])
        if extension is not None and _raw_value(extension[0], "XTENSION") == "BINTABLE" and _raw_value(extension[0], "ZIMAGE") == "T":
            headers.append((extension[0], primary[1], extension[1]))
    return headers


def is_compact(path):
    """Whether the file at `path` is a tile-compressed FITS image."""
    try:
        with open(path, "rb") as file:
            headers = _headers(file)
    except OSError:
        return False
    return headers is not None and len(headers) == 2


# what is left out of a FITS file's identity: what differs each time the same image is written, and the seal
VOLATILE = ("DATE",) + SEAL


def _digest(file, headers):
    """The SHA-256 that files.ts gives a FITS file: "FITS", the cards of its headers but the volatile ones, and
    every byte after the last of those headers."""
    hash = hashlib.sha256(b"FITS")
    for cards, _, _ in headers:
        for card in cards:
            if card[:8].rstrip().decode("latin-1") not in VOLATILE:
                hash.update(card)
    file.seek(headers[-1][2])
    for chunk in iter(lambda: file.read(1 << 20), b""):
        hash.update(chunk)
    return hash.hexdigest()


def identity(path):
    """What the server identifies the file at `path` by (server/src/engine/files.ts, sha256File): of a FITS
    file its content but the card that says when it was written; of a compact file that carries its seal and
    is still what was sealed, the identity of the plain file it was made from."""
    with open(path, "rb") as file:
        headers = _headers(file)
        if headers is None:
            file.seek(0)
            hash = hashlib.sha256()
            for chunk in iter(lambda: file.read(1 << 20), b""):
                hash.update(chunk)
            return hash.hexdigest()
        digest = _digest(file, headers)
    if len(headers) == 2:
        plain, check = _raw_value(headers[1][0], "SBPLAIN"), _raw_value(headers[1][0], "SBCHECK")
        if plain and check == digest:
            return plain
    return digest


def _card_text(name, value, comment=""):
    if isinstance(value, bool):
        text = "T" if value else "F"
    elif isinstance(value, int):
        text = str(value)
    elif isinstance(value, float):
        text = repr(value).upper()
        if "." not in text and "E" not in text:
            text += ".0"
    else:
        text = "'" + str(value).replace("'", "''").ljust(8) + "'"
        return (f"{name:<8}= {text:<20}" + (f" / {comment}" if comment else ""))[:CARD].ljust(CARD).encode("ascii", "replace")
    return (f"{name:<8}= {text:>20}" + (f" / {comment}" if comment else ""))[:CARD].ljust(CARD).encode("ascii", "replace")


def set_card(path, name, value, comment=""):
    """Sets one keyword of the image's header in the FITS file at `path` (the primary header, or a compact
    file's extension) to a number, in place: the card that has it is written anew, or a card is put in before
    END. Nothing else of the file is read as FITS or checked, so a header with a card no reader would accept
    (cameras write them) is left as it is, and the pixels are not touched. Only where the header has no room
    left for one more card is the file written again whole. (A compact file so changed is no longer what it
    was sealed as, and is identified by its content again: `identity`.)"""
    card = _card_text(name, value, comment)
    with open(path, "r+b") as file:
        headers = _headers(file)
        if headers is None:
            raise ValueError(f"{path} is not a FITS file: its header does not end")
        cards, start, end_at = headers[-1]
        key = name.encode("ascii").ljust(8)
        there = next((at for at, one in enumerate(cards) if one[:8] == key), None)
        if there is not None:
            file.seek(start + there * CARD)
            file.write(card)
            return
        end = len(cards)
        if start + (end + 1) * CARD < end_at:  # room for END one card further on
            file.seek(start + end * CARD)
            file.write(card + b"END".ljust(CARD))
            return
        # no room: the header grows by a block, and everything after it moves
        file.seek(end_at)
        rest = file.read()
        grown = b"".join(cards) + card + b"END".ljust(CARD)
        grown += b" " * (-len(grown) % BLOCK)
        file.seek(start)
        file.write(grown + rest)
        file.truncate()


def compact(path):
    """Writes the plain FITS image of 32-bit floats at `path` again tile-compressed, as Siril's `setcompress 1
    -type=rice 64` does (docs/engine.md, "Compact image files"): Rice, each row a tile, quantized to 1/64 of the
    noise of its row with subtractive dithering that keeps exact zeros (SUBTRACTIVE_DITHER_2), the dither seeded
    by the pixels themselves rather than the clock, so that the same image is the same file every time. The
    header is that of the image but for the cards of the layout. It is sealed with the identity of the plain
    file (SBPLAIN), and with that of itself (SBCHECK), so that the server identifies it as the plain file it is
    made from as long as it is that file (`identity`). Returns whether it was written; anything else (integers,
    a file compressed already, no image) is left as it is."""
    with open(path, "rb") as file:
        headers = _headers(file)
    if headers is None or len(headers) != 1:
        return False
    with fits.open(path, memmap=False, do_not_scale_image_data=True) as hdus:
        if len(hdus) != 1:
            return False
        hdu = hdus[0]
        scaled = float(hdu.header.get("BZERO", 0)) != 0 or float(hdu.header.get("BSCALE", 1)) != 1
        if hdu.header.get("BITPIX") != -32 or int(hdu.header.get("NAXIS", 0)) not in (2, 3) or scaled or hdu.data is None:
            return False
        data = hdu.data
        header = fits.Header()
        for card in hdu.header.cards:
            if card.keyword in LAYOUT or card.keyword in SEAL or card.keyword in ("", "END"):
                continue
            try:
                header.append(card, end=True)
            except Exception:
                continue
    plain = identity(path)
    header["SBPLAIN"] = plain
    header["SBCHECK"] = "0" * 64
    # (a name of this process's own: two servers compacting one cache never write into each other's file; the
    # compression is deterministic, so whichever rename comes last leaves the same bytes)
    made = f"{path}.{os.getpid()}.compact"
    compressed = fits.CompImageHDU(
        np.ascontiguousarray(data),
        header=header,
        compression_type="RICE_1",
        quantize_level=64,
        quantize_method=2,  # SUBTRACTIVE_DITHER_2
        dither_seed=-1,  # DITHER_SEED_CHECKSUM: from the pixels of the first tile
    )
    try:
        compressed.writeto(made, overwrite=True, output_verify="silentfix+ignore")
        with open(made, "r+b") as file:
            sealed = _headers(file)
            if sealed is None or len(sealed) != 2:
                raise ValueError(f"astropy wrote {made} as no compact file")
            cards, start, _ = sealed[1]
            at = next(index for index, card in enumerate(cards) if card[:8] == b"SBCHECK ")
            check = _digest(file, sealed)
            file.seek(start + at * CARD)
            file.write(_card_text("SBCHECK", check))
        os.replace(made, path)
    finally:
        if os.path.exists(made):
            os.remove(made)
    return True


def plain_copy(source, target):
    """`target` is the image of `source` as a plain FITS file, for a program that reads no compact one (RC
    Astro's tool): the same samples, the header but its layout and the seal."""
    with fits.open(source, memmap=False) as hdus:
        hdu = next((h for h in hdus if h.data is not None and getattr(h.data, "ndim", 0) >= 2), None)
        if hdu is None:
            raise ValueError(f"{source} holds no image")
        header = fits.Header()
        for card in hdu.header.cards:
            if card.keyword in LAYOUT or card.keyword in SEAL or card.keyword in ("", "END"):
                continue
            try:
                header.append(card, end=True)
            except Exception:
                continue
        fits.PrimaryHDU(np.ascontiguousarray(hdu.data), header=header).writeto(target, overwrite=True, output_verify="silentfix+ignore")


def keyword(path, name, default=None):
    try:
        return image_header(path).get(name, default)
    except Exception:
        return default
