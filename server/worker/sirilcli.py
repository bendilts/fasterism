"""Running Siril: one script, in one directory, with the app's own configuration file.

Which way up. Siril takes every FITS file to be stored from the bottom row, whatever its ROWORDER says (seen in
1.4.4: `crop 0 0 w h` takes the last rows of the file, `savejpg` writes the file's rows from the last). The
app's images are stored from the top unless they say otherwise (fitsio.py), so to Siril they are upside down.
For most commands that changes nothing. For the few it does (a crop's rectangle, the sense of a rotation, a
plate solution's parity, a picture written by Siril) the image is turned over first and back afterwards:
`upright_lines`.
"""

import os
import re
import subprocess
import threading
import time

ANSI = re.compile(r"\x1b\[[0-9;]*[A-Za-z]")
NOISE = re.compile(r"^(progress:|\d+: running command|closing pipes|free and close|Siril is started as)")


class SirilError(Exception):
    pass


def quoted(path):
    """A path or a name as an argument of a Siril command."""
    text = str(path)
    return '"' + text.replace('"', "") + '"' if re.search(r"[\s'()\[\]]", text) else text


def header_lines(env):
    # (no compression, said every time: `setcompress` is saved in Siril's configuration, so whatever ran last
    # would otherwise decide whether `save` writes .fit or .fit.fz. Siril reads compact files, but never writes
    # them here: it seeds the dither of its quantization by the clock, so the same image saved twice would be two
    # files, and a step done again would not be found to give what it gave before. Where the settings say compact,
    # the server has the worker compress the images of the cache afterwards, seeded by the pixels: ops_cache.py,
    # docs/engine.md, "Compact image files")
    lines = ["requires 1.4.0", "setext fit", "set32bits", "setcompress 0"]
    threads = env.get("threads")
    if threads:
        lines.append(f"setcpu {int(threads)}")
    return lines


# Siril starts a Python of its own a moment after it starts, whatever it is asked to do, to see that its
# scripting module is up to date. On macOS that Python may only be started while Siril itself is running: when a
# short script has Siril gone before then, the system kills the Python as it starts and files a crash report,
# with a dialog on the user's screen. A script that fails ends Siril just as soon, input or not (a `load` of a
# file that is not there, within a few milliseconds). So Siril is given its script on standard input, which it
# runs line by line as it arrives: the header lines first, which do not fail, and the step's own lines, then the
# end of the input (which is what ends Siril), only once its Python has said it is there; or has been given time
# enough to, where it says nothing. Saying so is not the last of it: Siril starts a Python again right after
# (seen in 1.4.4: one that asks for the bytecode's magic number, some 15 ms later), so it is also waited for
# Siril to have had no program of its own running for a moment (`QUIET`), as far as `pgrep` sees.
PYTHON_READY = ("Python module is up-to-date", "Python module updated", "Failed to", "python is not", "Python scripts will be unavailable")
PYTHON_STARTING = "Preparing python virtual environment"
WAIT_FOR_START = 3.0  # how long Siril is given to begin starting its Python at all
WAIT_FOR_READY = 20.0  # and, once it has begun, how long that Python is given to say it is there
QUIET = 0.15  # how long Siril is to have had no program of its own running, once its Python has said it is there
WAIT_FOR_QUIET = 5.0  # and how long that is waited for at most

# A job that is cancelled is told so (SIGTERM, server/src/engine/worker.ts) before it is killed, for the same
# reason: a Siril killed while it is starting its Python leaves the system to kill that Python, with a crash
# report. So the worker ends each Siril it runs only once that Siril's Python is there (or has had its time), and
# then itself; no Siril is started once it has been told. The engine kills what is left after it has ended.
_runs = []  # the Sirils at work: {"child", "state"}
_runs_lock = threading.Lock()
_stopping = threading.Event()


def _past_python(run_state):
    """Whether a Siril is past the start of its Python: it has been given the rest of its script, or is gone."""
    return run_state["child"].poll() is not None or run_state["state"]["past"]


def _has_children(pid):
    """Whether the process `pid` has a program of its own running (False where that cannot be asked)."""
    if os.name == "nt":
        return False
    try:
        return subprocess.run(["pgrep", "-P", str(pid)], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL).returncode == 0
    except OSError:
        return False


def stop():
    """The job is cancelled (the worker's SIGTERM handler): each Siril is ended once it is past the start of its
    Python, and then the worker, from a thread of its own (the main thread may be reading what Siril says)."""
    if _stopping.is_set():
        return
    _stopping.set()

    def stopper():
        while True:
            with _runs_lock:
                if all(_past_python(run_state) for run_state in _runs):
                    for run_state in _runs:
                        try:
                            run_state["child"].kill()
                        except OSError:
                            pass
                    os._exit(1)
            time.sleep(0.02)

    threading.Thread(target=stopper, daemon=True).start()


def run(env, lines, cwd, log=None, name="script"):
    """Runs the commands in `cwd`. Returns what Siril said, line by line. Raises SirilError with its complaint."""
    binary = env.get("siril")
    if not binary or not os.path.exists(binary):
        raise SirilError(f"Siril was not found at {binary}: say where it is in Settings › Siril")
    header = "\n".join(header_lines(env)) + "\n"
    body = "".join(line + "\n" for line in lines)
    text = header + body
    # (kept beside the work for whoever wants to see what was run; Siril reads it from its input)
    with open(os.path.join(cwd, f"{name}.ssf"), "w", encoding="utf-8") as out:
        out.write(text)
    command = [binary]
    if env.get("sirilIni"):
        command += ["-i", env["sirilIni"]]
    command += ["-d", cwd, "-s", "-"]
    said = []
    state = {"starting": None, "ready": False, "past": False, "closed": False}
    with _runs_lock:
        # (not started once the job is cancelled: the worker is about to end)
        if _stopping.is_set():
            raise SirilError("the step was cancelled")
        started = time.monotonic()
        child = subprocess.Popen(
            command, stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, cwd=cwd, text=True, errors="replace"
        )
        run_state = {"child": child, "state": state}
        _runs.append(run_state)
    lock = threading.Lock()

    def finish_input():
        # the step's own lines, and the end of the input (only the end, if Siril is gone already)
        with lock:
            if not state["closed"]:
                state["closed"] = True
                try:
                    if child.poll() is None:
                        child.stdin.write(body)
                        child.stdin.flush()
                except OSError:
                    pass
                try:
                    child.stdin.close()
                except OSError:
                    pass

    def watch():
        # gives Siril the rest of its script once its Python is there (and the programs it starts after it are
        # done), or has had its time
        ready = None  # when Siril's Python said it was there
        quiet = None  # since when Siril has had no program of its own running
        while child.poll() is None and not state["closed"]:
            now = time.monotonic()
            if state["ready"]:
                ready = ready or now
                if _has_children(child.pid):
                    quiet = None
                else:
                    quiet = quiet or now
                if (quiet is not None and now - quiet > QUIET) or now - ready > WAIT_FOR_QUIET:
                    break
            elif state["starting"] is None and now - started > WAIT_FOR_START:
                break
            elif state["starting"] is not None and now - state["starting"] > WAIT_FOR_READY:
                break
            time.sleep(0.02)
        state["past"] = True
        finish_input()

    try:
        child.stdin.write(header)
        child.stdin.flush()
    except OSError:
        pass
    watcher = threading.Thread(target=watch, daemon=True)
    watcher.start()
    sink = open(log, "a", encoding="utf-8") if log else None
    try:
        for raw in child.stdout:
            for piece in raw.replace("\r", "\n").split("\n"):
                line = ANSI.sub("", piece).strip()
                if not line:
                    continue
                if PYTHON_STARTING in line:
                    state["starting"] = time.monotonic()
                elif any(marker in line for marker in PYTHON_READY):
                    state["ready"] = True
                if NOISE.match(line) or "ython" in line and ("virtual environment" in line or "module" in line):
                    continue
                line = re.sub(r"^log: ", "", line)
                said.append(line)
                if sink:
                    sink.write(line + "\n")
    finally:
        if sink:
            sink.close()
        finish_input()
    code = child.wait()
    with _runs_lock:
        _runs.remove(run_state)
    watcher.join(timeout=1)
    if not any("Script execution finished successfully" in line for line in said):
        raise SirilError(complaint(said, code))
    return said


def complaint(said, code):
    """What went wrong, from what Siril said before it gave up."""
    wrong = [
        line
        for line in said
        if re.search(r"error|fail|cannot|could not|not found|no such|invalid|unknown command|aborted|not enough|unable", line, re.I)
        and "0 failed" not in line
    ]
    tail = wrong[-3:] if wrong else said[-3:]
    text = "; ".join(tail) if tail else f"it ended with code {code} and said nothing"
    return f"Siril: {text}"


def upright_lines(lines, flip):
    """The commands with the loaded image turned the right way up for them and back again, when Siril has it upside down."""
    return (["mirrorx"] + list(lines) + ["mirrorx"]) if flip else list(lines)
