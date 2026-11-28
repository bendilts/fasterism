"""What an operation is given, and how a job is run: once, or once for each file of the input it is run over."""

import os
import re
import shutil
import tempfile

OPERATIONS = {}


class JobError(Exception):
    """Something the user can act on: said as it is, without a trace."""


def operation(name, masked=False, batch=False):
    """Registers an operation. `masked`: its out_image is blended with what arrived through the mask on in_mask.
    `batch`: it does a set itself when the job is run over one (job.map); otherwise it is called once per file."""

    def register(function):
        function.masked = masked
        function.batch = batch
        OPERATIONS[name] = function
        return function

    return register


def stem(path):
    name = os.path.basename(path)
    for ending in (".fits.fz", ".fit.fz", ".fits.gz", ".fit.gz"):
        if name.lower().endswith(ending):
            return name[: -len(ending)]
    return os.path.splitext(name)[0]


def safe(name):
    """A frame's own name as the name of what was made of it: all of it but what a file name cannot hold. (Siril
    never sees these names: its commands work on files the worker names itself.)"""
    return re.sub(r"[\\/:\x00-\x1f]+", "_", name).strip() or "image"


class Context:
    def __init__(self, job, env):
        self.job = job
        self.env = env
        self.op = job["op"]
        self.name = job.get("name") or "step"
        self.params = job.get("params") or {}
        self.options = job.get("options") or {}
        self.inputs = job.get("inputs") or {}
        self.out_dir = job["outDir"]
        self.log_path = job.get("log")
        self.outputs = {}
        self.message = None
        self.results = None
        self._scratch = []

    # ---- what arrives ----
    def files(self, port):
        return list(self.inputs.get(port) or [])

    def has(self, port):
        return len(self.files(port)) > 0

    def file(self, port):
        files = self.files(port)
        if not files:
            raise JobError(f"nothing arrives on {port}")
        return files[0]

    def path(self, port):
        return self.file(port)["path"]

    # ---- what is given ----
    def out(self, name):
        os.makedirs(self.out_dir, exist_ok=True)
        return os.path.join(self.out_dir, name)

    def emit(self, port, path, sidecar=None):
        entry = {"path": path}
        if sidecar:
            entry["sidecar"] = sidecar
        self.outputs.setdefault(port, []).append(entry)

    def log(self, text):
        if not self.log_path:
            return
        try:
            with open(self.log_path, "a", encoding="utf-8") as out:
                out.write(str(text).rstrip("\n") + "\n")
        except OSError:
            pass

    # ---- room to work in ----
    def scratch(self, label="work"):
        base = os.path.dirname(os.path.abspath(self.out_dir)) or None
        os.makedirs(base, exist_ok=True)
        directory = tempfile.mkdtemp(prefix=f"{label}-", dir=base)
        self._scratch.append(directory)
        return directory

    def cleanup(self):
        if self.env.get("keepScratch"):
            return
        for directory in self._scratch:
            shutil.rmtree(directory, ignore_errors=True)

    def frame(self, port, entry, name):
        """This job as if `entry` alone had arrived on `port`, its files named after `name`."""
        job = dict(self.job)
        job["inputs"] = {**self.inputs, port: [entry]}
        job["name"] = name
        job.pop("map", None)
        child = Context(job, self.env)
        child._scratch = self._scratch
        return child


def unique_names(entries):
    """A name for each file of a set, after its own, and no two the same."""
    seen = {}
    names = []
    for entry in entries:
        base = safe(stem(entry["path"]))
        count = seen.get(base, 0)
        seen[base] = count + 1
        names.append(base if count == 0 else f"{base}_{count + 1}")
    return names


def run_job(context):
    import ops  # noqa: F401  (registers every operation)

    function = OPERATIONS.get(context.op)
    if function is None:
        raise JobError(f"the worker has no operation “{context.op}”")
    mapped = context.job.get("map")
    if mapped and not function.batch:
        entries = context.files(mapped)
        messages = []
        for entry, name in zip(entries, unique_names(entries)):
            child = context.frame(mapped, entry, name)
            function(child)
            finish(child, function)
            for port, files in child.outputs.items():
                for made in files:
                    # (a frame's sidecar stays with what the frame became)
                    if port == "out_image" and "sidecar" not in made and entry.get("sidecar"):
                        made = {**made, "sidecar": entry["sidecar"]}
                    context.outputs.setdefault(port, []).append(made)
            if child.message:
                messages.append(child.message)
        # (what every image said alike is said once; what they said each for itself is not said at all)
        same = len(messages) == len(entries) and len(set(messages)) == 1
        context.message = f"{len(entries)} images" + (f": {messages[0]}" if same else "")
        return
    function(context)
    finish(context, function)


def finish(context, function):
    if function.masked and context.has("in_mask") and context.outputs.get("out_image"):
        from masking import through_mask

        for made in context.outputs["out_image"]:
            through_mask(context, made["path"])
