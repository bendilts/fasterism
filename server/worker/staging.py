"""Putting the files of a job where Siril looks for them: links under the names its commands use."""

import os
import shutil
import subprocess

FITS_ENDINGS = (".fit", ".fits", ".fts")


def is_fits(path):
    return path.lower().endswith(FITS_ENDINGS)


def link(source, target):
    """`target` is `source` under another name: a link where the system has them, else a copy."""
    if os.path.lexists(target):
        os.remove(target)
    try:
        os.symlink(os.path.realpath(source), target)
    except OSError:
        shutil.copyfile(source, target)


def clone(source, target):
    """`target` is a file of its own with what `source` holds. Where the file system can share the blocks of the two
    until one is written to (APFS, Btrfs, XFS), it does: a clone of a frame of a hundred megabytes whose header
    alone is then changed takes next to no room and no time. Elsewhere it is a copy."""
    if os.path.lexists(target):
        os.remove(target)
    real = os.path.realpath(source)
    for command in (["cp", "-c", real, target], ["cp", "--reflink=auto", real, target]):
        try:
            if subprocess.run(command, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL).returncode == 0 and os.path.exists(target):
                return
        except OSError:
            break
        if os.path.lexists(target):
            os.remove(target)
    shutil.copyfile(real, target)


def staged(source, directory, name):
    """Links `source` into `directory` as `name` with an ending Siril reads it by. Returns the file's name there."""
    ending = ".fit" if is_fits(source) else os.path.splitext(source)[1].lower()
    target = name + ending
    link(source, os.path.join(directory, target))
    return target


def sequence(entries, directory, name="f"):
    """The files as a sequence Siril finds by itself: `<name>_00001.fit` and so on, in the order given.
    Returns the sequence's name as commands take it. Every file must be FITS."""
    os.makedirs(directory, exist_ok=True)
    for index, entry in enumerate(entries, start=1):
        link(entry["path"], os.path.join(directory, f"{name}_{index:05d}.fit"))
    return f"{name}_"


def move(source, target):
    os.makedirs(os.path.dirname(target), exist_ok=True)
    if os.path.lexists(target):
        os.remove(target)
    shutil.move(source, target)
