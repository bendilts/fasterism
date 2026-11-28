"""Siril's own scripts that a step runs with `pyscript`: StarNet.py, the script StarNet's authors keep for Siril.

Siril goes on with the next line after such a script has failed (an option it does not know, no StarNet, a
StarNet that stopped), and the image is then as it was: the `save` after it writes the untouched image as if
the script had done its work. So whether it did is told from what it said, and from the files it should have
written: a script that did not say it was done (`done` of the script, shared/src/tool/sirilscript.ts:
PyScript), or that left out a file it was asked for, fails the step with its own words.
"""

import os
import re

import sirilcli
from context import JobError

# what Siril says, and the Python packages the script makes sure of, among the script's own lines
SIRILS_OWN = re.compile(
    r"^(Running command|input command|SHM allocation|Saving FITS|Reading FITS|HDU \d|Setting CWD|Script execution|Total execution"
    r"|OK! This script|Keyword has been changed|FILTER\s*=|\S+ is installed|Exiting batch)"
)
# StarNet's own reports of what it read and how, which are no complaint
REPORTS = re.compile(r"^(Info \[|Working:|Restoring neural|Loading |Writing |Linear mode|Saved |Path: |StarNet \d+\.\d+\.\d+ found)")


def with_program(line, script, env):
    """The `pyscript` line with the program the app's Siril configuration names, for a script that runs one (`--exe=`)."""
    program = script.get("program")
    path = env.get(program) if program else None
    if not path or not line.startswith(f"pyscript {script['name']}"):
        return line
    return f"{line} {sirilcli.quoted('--exe=' + str(path))}"


def complaint(said, script):
    """What the script said went wrong, in its own words: the error of its arguments, the last thing it said
    that is no report of its work (with the lines that went on from it), or the last of a Python trace."""
    name = script["name"]
    speaker = script["speaker"]
    for line in reversed(said):
        if line.startswith(f"{name}: error:"):
            return line[len(f"{name}: error:") :].strip()
    for index in range(len(said) - 1, -1, -1):
        line = said[index]
        if not line.startswith(speaker):
            continue
        text = line[len(speaker) :].strip()
        if REPORTS.match(text) or text == "":
            continue
        # (a message of several lines: the ones after it that are neither Siril's nor another of the script's)
        more = []
        for after in said[index + 1 : index + 4]:
            if after.startswith(speaker) or SIRILS_OWN.match(after):
                break
            more.append(after)
        return " ".join([text] + more)
    traced = [line for line in said if re.match(r"^\w*(Error|Exception)\b.*:", line)]
    if traced:
        return traced[-1]
    return None


def failure(said, runs):
    """Why a script of Siril's own did not do its work, in words; None if every run of one did. `runs`: for each
    image, the script its lines were (sirilScript's) and the directory it was run in."""
    ran = [(script, directory) for script, directory in runs if script and script.get("pyscript")]
    if not ran:
        return None
    script = ran[0][0]["pyscript"]
    name = script["name"]
    # (once for each image it was run on: any one of the things it says when done, as often)
    told = [line for line in said if line.startswith(script["speaker"]) or "input command:" in line]
    done = any(sum(marker in line for line in told) >= len(ran) for marker in script.get("done") or [])
    words = complaint(said, script)
    if not done:
        return f"{name} did not do its work" + (f": {words}" if words else " (it said nothing of why)")
    for given, directory in ran:
        for extra in given.get("extras") or []:
            if extra.get("required") and not os.path.exists(os.path.join(directory, extra["file"])):
                return f"{name} did not write {extra['file']}" + (f": {words}" if words else "")
    return None


def check(said, runs):
    """Fails the step (JobError) when a script of Siril's own that its lines ran did not do its work (`failure`)."""
    wrong = failure(said, runs)
    if wrong:
        raise JobError(wrong)


def not_found(error, scripts):
    """A JobError that says where to get a script of Siril's own that Siril did not find; None for any other failure."""
    if "('pyscript'): file not found" not in str(error):
        return None
    names = sorted({script["pyscript"]["name"] for script in scripts if script and script.get("pyscript")})
    if not names:
        return None
    return JobError(
        f"Siril did not find its script {', '.join(names)}: it comes with Siril's scripts repository (StarNetAstro). In Siril, "
        "Preferences › Scripts: use the online scripts repository and update it, then generate again"
    )
