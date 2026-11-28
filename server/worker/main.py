"""The engine's worker: one job, described in a file, done by this process (server/src/engine/worker.ts starts it).

    python main.py <request.json>

The request is { "job": WorkerJob, "env": { siril, sirilIni, starnet, rcastro, threads } }; the
answer is written beside it as result.json: { ok: true, outputs: { <port>: [{ path, sidecar? }] }, message,
results? } or { ok: false, error }. A job names an operation (ops*.py) and what it works on. Killing this
process, and the programs it started with it, is how a job is cancelled: told first (SIGTERM), it ends the Sirils
it runs once each is past the start of its own Python (sirilcli.stop), and then itself, and is killed after that. What a job writes is written plain:
the server has the images of the cache compressed afterwards, while nothing is generated (ops_cache.py).
"""

import json
import os
import signal
import sys
import traceback

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

from context import Context, JobError, run_job  # noqa: E402
import sirilcli  # noqa: E402


def main():
    if hasattr(signal, "SIGTERM") and os.name != "nt":
        signal.signal(signal.SIGTERM, lambda _signal, _frame: sirilcli.stop())
    request_path = sys.argv[1]
    with open(request_path, encoding="utf-8") as source:
        request = json.load(source)
    job, env = request["job"], request.get("env", {})
    context = Context(job, env)
    try:
        run_job(context)
        answer = {"ok": True, "outputs": context.outputs, "message": context.message}
        if context.results is not None:
            answer["results"] = context.results
    except Exception as error:  # every failure is the job's answer
        context.log(traceback.format_exc())
        text = str(error) if isinstance(error, (JobError,)) or str(error) else type(error).__name__
        answer = {"ok": False, "error": text or type(error).__name__}
    finally:
        context.cleanup()
    target = os.path.join(os.path.dirname(request_path), "result.json")
    with open(target + ".tmp", "w", encoding="utf-8") as out:
        json.dump(answer, out)
    os.replace(target + ".tmp", target)


if __name__ == "__main__":
    main()
