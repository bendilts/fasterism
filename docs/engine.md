# The engine (`server/src/engine/`)

The principles it is built on:

- **One place decides.** The server plans, hashes, caches and queues; whatever touches pixels is done by a
  worker, which is handed one step at a time as a job, each job a process of its own that ends with it
  ("The worker" below), so nothing has to be guessed afterwards about what was cached; a step found cached
  starts no process, and neither does one that only chooses among files, but for a picture of an image that
  has none yet. `shared/src/execution/plan.ts` turns a workflow and a target into the flat list of steps:
  composites are taken apart, and lines through their Input and Output steps are followed to the other side,
  so execution never sees a composite. A flat step is named by its path (`node_block/node_select`).
- **A step is identified by what goes into it**: its tool, the tool's version and its revision in this app
  (`shared/src/tool/revisions.ts`), its settings, and the content hashes of the files arriving on its inputs
  (`engine.ts`). Not by which steps are upstream. So a step that runs again and gives the same files leaves
  everything after it cached, and the same frames reached another way are the same work. Whether a step is
  cached is therefore known only when the steps before it are done, which is why a generation finds out step
  by step. Content hashes are remembered per file by size and modification time, and FITS keywords per content
  hash (`files.ts`: `index/hashes.json` and `index/keywords.json` in `<home directory>/.fasterism/`, kept
  from one run of the server to the next), so a night's frames are not hashed again for every generation; the keywords of what a
  step gives are read as soon as it gives it, while the files are there. The content of a FITS file is all of
  it but the card that says when the file was written (`DATE`), which differs each time the same image is
  written. So a step done again gives the same files, by their hashes, and what was cached after it stays
  cached. A compact file is the plain file it was made from ("Compact image files" below). A frame that has a sidecar ("Calibrating, registering and stacking" below) is identified by both,
  the frame's content and the sidecar's. The one tool that looks further than its inputs says what else its
  result is made of (a runner's `identity`, part of its cache key): Write-up, which describes the steps
  upstream. A step run over a set says so in its key too (`over`, the input it is run over:
  "A step over a set, frame by frame" ([tools.md](tools.md))), and so do the extra outputs it makes only for a
  line that leaves them (`extras`: "Extra outputs" below), which make another result.
- **The cache** is `<home directory>/.fasterism/cache/<key>/`: `record.json` (the output files by port,
  the hashes of the files that arrived by input port, the status line, what the run measured), `files/` (what
  the step wrote, its images plain as it wrote them, or compact once the compactor has come to them: "Compact image files" below) and, for a step the worker did, `console.log` (what Siril and the other programs printed).
  While a job is at work its scratch directories are beside those (`Context.scratch` in
  `server/worker/context.py`), and they are removed when it ends. The cache is kept within the limits of the
  settings (100 GB and 7 days unless changed; `cachegc.ts`). An entry, removed whole, goes once it has not
  been used for longer than the maximum age. While the cache is bigger than the maximum size, the files of
  entries go first and their records stay: first of the entries that a step after them read (a record names
  their hashes among what arrived), used longest ago first, then of the rest, and only then are entries
  removed whole, used longest ago first. **What a workflow is made for** is never touched by either: the
  entries of what the JPEG, TIFF and Write-up steps of the library's workflows (not those in its trash) gave
  when they were last done, while that is still what they give, the last attempt at the step as it is now (its
  fingerprint ([generating.md](generating.md))) having completed or found it cached (`libraryOutputs` in
  `server/src/librarypictures.ts`, the `keep` of `collectGarbage`). They are small, they are what the user
  downloads, and they are what the start page pictures a workflow by: let go, the next generation of the workflow
  would make them again from what is left upstream, and the start page would show nothing, or an image from
  before the end, until then. An edit upstream of such a step, or deleting its workflow, makes its entry one
  like any other; only "Clear cache" removes it all the same. **A record without its files** still counts: it says by their hashes
  what the step gave, which is all the steps after it need to be found cached. The files are needed by a step
  that has to run, and by what the generation is for (a step that nothing else in the plan reads): then the
  step that gave them is done again first (its status says it is making its files again), and as it gives the
  same files (by their hashes, above), what comes after it stays cached; a step that gives what another wrote
  (Pick one frame) has its files back once that one is done again. Until then what such a step gave is not
  handed out (`outputFile`, a real preview's inputs: "no longer kept"), and its picture is shown as it was
  made. When an entry was last used is the modification time of its directory, set when it is written, taken
  from the cache or its files are handed out, and kept as it was when its files are let go. This is looked at
  a minute after the server starts, every hour and each time the queue empties, never while a generation runs,
  and an entry used in the last ten minutes is never touched; the compactor ("Compact image files" below) waits
  for it, and it for a batch of the compactor at work. Files steps are never cached: the folder is read
  every time.
- **A step that came with a shared workflow** (`imports.ts`; [sharing.md](sharing.md)) is not run and has no
  cache entry: it gives the files that came with it, kept in `<home directory>/.fasterism/imports/`, which
  neither the cleanup nor "Clear cache" touches.
- **Steps at once** (`limiter.ts`, `WorkerPool` in `worker.ts`, the setting `siril.parallel`: 1 unless
  changed, at most 8). A plan is not done in the order it lists its steps: each step starts once the steps it
  reads are done (`runPlan`), so the channels of an image go side by side. A step found cached takes nothing;
  one that has to run first takes one of the **slots** (`StepLimiter`, one for the whole server, as many as
  the setting says, asked each time one is wanted or given back), and only then is it "working": until then it
  is not started. It keeps the slot until its pictures are made too: they are jobs of the worker as the step
  was, and what reads the step is not kept waiting for a picture that stands behind other steps. The slots go
  to the generation asked for first, and among its steps to the one that asked first, so a later generation
  fills what an earlier one leaves free and never holds it up. As many generations run at once as there are
  slots (`GenerationQueue`: with one slot, one after the other), the rest wait as queued. Two generations that
  come to the same step (two targets of one workflow share most of theirs) do it once: whoever is second waits
  for the entry being written and finds it cached (`alone` in `engine.ts`). So does a step that another server
  on the same home is making (a second instance, a dev server): the entry is taken by making the folder
  `locks/<key>` beside `cache/`, which holds the owner's process id, and one whose owner is no longer running is
  taken over (`lockEntry`; without it the second emptied the entry under the first, whose Siril then failed to
  save into a working folder that was gone). When a step fails, no step of its
  generation starts after it, those at work finish (what they give is cached), and then the generation ends as
  failed; cancelling stops those at work, each by killing the processes of its job. What is shared by
  generations side by side is written by one at a time: the index of hashes and keywords is one object for a
  directory (`fileIndex`), and a picture of one image is looked at or made by one step at a time
  (`ensurePicture`). The jobs run in **a pool** (`WorkerPool`), as many side by side as the setting says,
  asked for each job: a job that finds no room waits for the first to end, a preview somebody is looking at
  before the steps. Steps side by side share the cores: with more than one step at once each Siril is told how
  many threads it may take (`setcpu`: the cores divided by the steps at once, by four at the most, and never
  fewer than two; `environment.ts`), and the worker's own operations that do the frames of a set side by side
  take no more processes than that. With one step at a time Siril takes every core.
- **One at a time on the graphics processor** (`gpu.ts`). RC Astro's three tools and StarNet (the star removal,
  which runs it through Siril's script StarNet.py, and Reduce stars, which runs it the same way) run a neural network on the graphics
  processor over the whole image, and two of them at once compete for its memory where each alone is done in
  seconds. So whatever the number of steps at once, one of these runs at a time. A step of one of them asks
  for its slot as of that kind (`exclusive` of `StepLimiter.acquire`): while another of them has a slot it is
  passed over and the slots go to whatever else waits, so it waits without holding one. And the pool gives the
  jobs of these tools their turn one after the other (`WorkerPool.run`, before a place is taken), which holds
  for what is not a step too: the real preview of such a step waits for a step of that kind at work. A tool is
  put on the list (`HEAVY_GPU_TOOLS`) when it is known or believed to take the graphics processor for itself.
- **The worker** (`worker.ts`, `server/worker/`). One job is one process: `LocalWorker` writes `request.json`
  into a temporary directory (`{ job, env }`: the job, and where the programs are), starts the app's Python
  worker on it (`server/worker/main.py`, run by the Python of the app's own environment), and when that has
  ended reads `result.json` beside it: `{ ok: true, outputs, message, results? }`, the output files by port, a
  status line and what the operation measured, or `{ ok: false, error }`. A job (`WorkerJob`) names an
  operation (`op`) and carries the step's settings, the files arriving by input port (each with its sidecar
  and hash), where to write (`outDir`), where to put what Siril and the others print (`log`), whatever else
  the operation needs (`options`), `maskInverted`, and `map`, the input the step is run over. Nothing is kept
  running between jobs, so there is nothing to keep alive, to restart or to be left behind: Siril starts in
  about a third of a second. The process is started in a process group of its own. A job that is cancelled is
  told first (SIGTERM): the worker ends each Siril it runs once that Siril is past the start of its own Python
  (below), starts no other, and ends; then the group is killed, whatever else the worker started with it (after
  30 seconds if the worker has not ended by then, and at once on Windows); a worker that ends without an
  answer is an error that quotes the last lines of what it wrote to its error stream, and one whose answer is
  not JSON of that shape is "The worker gave an answer that could not be read". Every operation is Python: what
  the app worked out in TypeScript in a Node process of its own is now Siril's (Curves is Siril's `pm`:
  "Curves is Siril's `pm` too" ([tools.md](tools.md))).
- **The Python worker** (`server/worker/`). `main.py` reads the request, runs the job and writes the answer;
  every failure is the job's answer, with its trace in the log, and a `JobError` is something the user can act
  on, said as it is. `context.py` has what an operation is given (`Context`: the files arriving, `emit` for
  what it gives, `scratch` for room to work in) and how a job is run (`run_job`): once, or, for a job that
  says `map`, once for each file of that input as if that one alone had arrived, each result named after its
  frame (`unique_names`: the frame's own name, numbered where two are called the same), a frame's sidecar kept
  on what it became on `out_image`, and every output given as the set of them all; an operation registered
  with `batch` does a set itself (a Siril step: one run of Siril for the whole set). The operations are
  registered by the modules `ops.py` imports: `ops_siril.py` (a Siril step), `ops_preprocess.py` (Calibrate,
  Register, Stack), `ops_skymatch.py` (Sky matching, whose description says how it is done),
  `ops_subframes.py` (the measurements of Select subframes, each said there, and its weights),
  `ops_picture.py` with `pictures.py` (pictures, values, histogram, statistics, the pixels of a region),
  `ops_realpreview.py` (a real preview), `ops_tools.py` (Auto crop, the two masks, Blend
  images), `ops_background.py` and `ops_survey.py` (Background model, Survey gradient), `ops_linearfit.py`
  (Linear fit, Background neutralization), `ops_stars.py` (Reduce stars, Measure PSF, the frame with the most stars),
  `ops_export.py` (JPEG, TIFF), `ops_external.py` (RC Astro's tools) and `ops_cache.py` (`compactFiles`, the
  compressing of the cache's images: "Compact image files" below). A job writes its images plain, whatever the
  settings say.
- **Images are FITS** (`server/worker/fitsio.py`; `server/src/engine/pixels/fits.ts` reads and writes them the same way for the server's tests). What a step gives
  is a FITS file of 32-bit floats, written with the header of the image it was made from but for the cards
  that describe the layout of the data. In memory an image is one or three channels of values in 0–1, row 0 at
  the top of the picture; integers are brought to that range by their bit depth, and a float file in camera
  units is divided by 65535, as Siril does: **a float image is in camera units when a sample of it is above
  10** (`CAMERA_UNITS_ABOVE`; tried with Siril 1.4.4, a file whose largest sample is 10 is read as it is, one
  whose largest is 10.1 divided, whichever row that sample is on, whatever `DATAMAX` says). Signed 16-bit
  samples with no `BZERO` are moved up by 32768 only where a sample is below zero, as Siril takes such a file;
  a float sample that is no number or infinite (a division by an empty flat) reads as 0, and so does not make
  the image one in camera units (where Siril differs: an infinite sample makes it divide the image, one that
  is no number it leaves out). Both readers do the same, the Python one of plain and compact files alike.
  **Which way up** a file is stored it says with `ROWORDER`; one that does not say is taken to be stored from
  the top, as cameras' own software writes it, and a file written here says what the image it was made from
  said. Siril takes every FITS file to be stored
  from the bottom row, whatever its `ROWORDER` says (seen in 1.4.4: `crop 0 0 w h` takes the last rows of the
  file), so to Siril the app's images are upside down. For most commands that changes nothing. For the few
  whose arguments go by it (a crop's rectangle, the sense of a rotation, a plate solution: `ORIENTED_COMMANDS`
  in `runners.ts`) the loaded image is turned over first and back afterwards (`upright_lines` in
  `server/worker/sirilcli.py`: the commands between two `mirrorx`), unless the file is stored from the bottom
  itself.
- **Compact image files** (the setting `cache.imageFiles`, Settings › Cache: "compact" unless changed, or
  "original"). Every image a step gives is a FITS file of 32-bit floats, 104 MB for a frame of 26 megapixels,
  and a cache of a few nights is hundreds of them. A step always writes its images plain, whatever the setting:
  compressing them is no part of generating (done in the job, it made a generation about a quarter slower).
  Compact, **the compactor** (`compactor.ts`) comes along behind: while nothing is being generated, queued or
  previewed, it has the worker write each plain image of the cache again tile-compressed, in place (the
  operation `compactFiles` in `server/worker/ops_cache.py`, `compact` in `server/worker/fitsio.py`), as Siril's
  `setcompress 1 -type=rice 64` would: Rice, a tile for each row, the floats quantized to a 64th of the noise of
  their row with subtractive dithering that keeps exact zeros (`SUBTRACTIVE_DITHER_2`, so the empty borders of
  registration stay empty to Siril's stack). A calibrated frame takes 29 MB, a registered one with its borders
  21 MB, a master 29 MB; each value is off by at most half a 64th of the noise, about 0.3% of it in the mean
  square, which nothing after it can tell; compressing one takes about 0.7 seconds of a core. Only the images a
  record names among what its step gave, files of the entry's own `files/` (not a link, not a frame that
  arrived and is given on as it is, not a file whose content another name shares), plain 32-bit floats: a raw
  frame of integers stays as it is, and an entry without a record (being written) is left alone. **When it
  works**: a minute or two after the server starts, every ten minutes, and each time the queue empties, as long
  as no generation runs or waits (`GenerationQueue.idle`) and the pool of the steps has no job at work or
  waiting (`WorkerPool.idle`: a real preview, the measuring of a region); with the setting Original it does
  nothing, and what it compressed stays so. An entry used in the last ten minutes (`GRACE_MS` of `cachegc.ts`,
  as for the cleanup: a preview or a download may be reading it) waits, and is looked at again once it is out
  of that grace; the entries used most recently go first, as the cache keeps them longest. It gives the worker
  a batch of twelve images at a time, three of them compressed side by side, in a worker of its own outside the
  pool (it never takes a step's place). **It stops the moment work arrives**: while a batch is at work it asks
  four times a second whether there is other work, and then puts a file beside the job (`stop`) after which the
  worker begins no other image; those begun are finished, a second or so, and the rest wait until all is quiet
  again (looked at again half a minute later). Each image is written into a file beside it named for the process
  (`<name>.<pid>.compact`) and renamed over it once whole, so whoever reads it reads the plain file or the
  compact one, never half of either, and two servers compacting one cache never write into each other's file
  (the compression is deterministic: whichever rename comes last leaves the same bytes); one left half written
  by a worker that was killed is removed the next time, once it is ten minutes old. It takes turns with the
  cleanup of the cache (`CacheLock` in `cachegc.ts`, also taken by "Apply limits now" and "Clear cache"): a
  batch at a time, so the two never work on one entry at once, and the cleanup measures the room the compact
  files take. Each round says in the server's log how many images it compressed, their bytes before and after,
  and how much is still plain; Settings › Cache says how much is still plain (`uncompressedFiles`,
  `uncompressedBytes` of `GET /api/cache`). A compact file is a FITS file of the standard convention for
  tile-compressed images (an empty primary header, the image a table in the first extension), under the same
  name, `.fit`: Siril reads it as any other (as an image, as a frame of a sequence, linked as `image.fit`), and
  so do astropy and DS9, and the worker's reader (`fitsio.read`, `image_header` for its header,
  `set_card`, which writes a keyword into the extension's header where the image's is); what does not is given
  a plain copy (`plain_copy`): RC Astro's tool ("0 axes" to it) and the Node process of the app's own
  arithmetic. Siril itself is never asked to compress (`setcompress 0`, "How Siril is run" below): it seeds its
  dither by the clock, so the same image saved twice is two different files. The worker seeds it by the pixels
  (`DITHER_SEED_CHECKSUM`), so the same image is the same file to the byte. **A compact file is the plain file
  it was made from** to the engine (`files.ts`): the worker seals it with the identity of the plain file
  (`SBPLAIN`) and with that of the compact file itself, the seal left out (`SBCHECK`), and as long as the file
  is still what was sealed (a keyword written into it since is a change) its identity is the plain one;
  otherwise it is its content, as any file's. So compressing changes nothing that is cached: a record names its
  files by path and by hash, both as they were, and the index of hashes, which remembers each file's hash with
  its size and time, is told the new ones by the compactor, which checks that the hash is still the plain
  file's. Nor does changing the setting: what is cached stays cached, plain or compact. What compressing does
  change is the values a step reads: **a step made again after its inputs were compressed** (its files let go
  by the cleanup and needed again, or a step run again on purpose) reads the compact image, a little off the plain one
  it read the first time, and so may give a little another image, and what follows it is generated again. The
  seal and the date are left out of every file's identity, and a header carries neither on (`carried`). The
  keywords of a compact file are its image's (the extension's header, its `ZNAXIS1` as `NAXIS1`, without what
  describes the table). A file downloaded from the cache (`GET /api/outputs` ([generating.md](generating.md)))
  is as the cache keeps it.
- **How Siril is run** (`server/worker/sirilcli.py`): its command line program, once for a job, in a directory
  of the job's own (`-d`), with the app's own configuration file (`-i`: "The programs" below) and its script
  on standard input (`-s -`). The script begins `requires 1.4.0`, `setext fit`, `set32bits`, `setcompress 0`
  (said every time, as Siril keeps it in its configuration file: "Compact image files" above), and `setcpu` with
  the threads it may take, and is also written beside the work as `script.ssf`, for whoever wants to see what
  was run. A run succeeded when Siril said that the script finished successfully; otherwise the step fails
  with what Siril complained of last (`complaint`). What Siril prints goes to the step's log, its progress
  lines left out. Siril is given only those first lines until its own Python is there: Siril starts a Python
  of its own a moment after it starts (about 0.2 s), whatever it is asked to do, and on macOS a Siril that has
  ended before then has the system kill that Python as it starts, with a crash report on the user's screen. A
  script that fails ends Siril at once, input open or not (a `load` of a file that is not there, within a few
  milliseconds), so the step's own lines, and the end of the input that ends Siril, wait until Siril says its
  Python module is there (up to 3 seconds for it to begin, and 20 more once it has begun). Even then it is not
  done: Siril starts one more Python some 15 ms after saying so (seen in 1.4.4), so the wait goes on until Siril
  has had no program of its own running for 150 ms, as `pgrep -P` sees it (5 seconds at most). That costs a step
  about half a second. The check of the Settings page waits the same way before ending its script, which cannot fail
  (`server/src/sirilapi.ts`). A
  cancelled job waits for the same before it ends a Siril (`stop`): a preview overtaken by the next is cancelled
  often within the moment its Siril is starting.
- **A Siril step** (`server/worker/ops_siril.py`, the operation `siril`): the runner makes the lines Siril is
  given from the step's settings (`sirilScript` in `shared/src/tool/sirilscript.ts`: "The Siril tools"
  ([tools.md](tools.md))) for each image that arrives, as their sizes, and their statistics where the settings
  go by them (the worker's `statistics`, asked first), differ from frame to frame; scripts that are the same
  for every image are sent once. In a directory of its own the image on `in_image` is `image.fit` and every
  other image that arrives `<port>.fit` (links, or copies where the system has no links:
  `server/worker/staging.py`), or each under the name the script's `staged` gives its port (Pixel math's I1.fit,
  I2.fit; a file that is not FITS is loaded and saved under that name first, as `pm` reads only FITS). The
  runner tells the script the size and channels of the image on every port (`others`); the image is loaded, the commands are run, and what is then loaded is saved as
  `result.fit`, unless the script names the file its commands wrote. Files the commands leave beside it go out
  on other ports (the script's `extras`: the three channels of a channel extraction, the stars of a star
  removal), and a tool that gives no image of its own gives only those. A set is done in one run of Siril, a
  directory for each image. A script with no lines loads the image and saves it as it is. A stretch given stars
  ("A stretch's stars" ([tools.md](tools.md)); the script's `stars`) runs Siril once more after that
  (`server/worker/stretchstars.py`): the same lines in two directories staged as the step's, one with the image as
  it arrived, the other with the stars screened onto it in its place, so that both are given the one curve; for
  Auto stretch, whose curve Siril finds in the image, the lines are the `mtf` of the numbers Siril said it applied
  the first time ("Applying MTF … with values"). The mask and the script's weight are applied to both as to the
  step's result, and what leaves on `out_stars` is the one unscreened from the other.
- **A script of Siril's own** (`server/worker/pyscripts.py`): a step whose lines run a Python script of
  Siril's with `pyscript` (the star removal's StarNet.py: "StarNet, a script of Siril's" ([tools.md](tools.md)))
  says so in its script (`pyscript` of a `SirilScript`: the script's file, what its lines begin with, what it
  says once done, and the program it runs). Siril goes on with the next line after such a script has failed (an
  option it does not know, no StarNet, a StarNet that stopped), so the `save` after it would write the image
  untouched as if the script had done its work. So the step fails, with the script's own words (the error of its
  arguments, else the last thing it said that is no report of its work, with the lines that go on from it, else
  the last line of a Python trace), unless the script said it was done (`StarNet: Working: Done!`, or the
  FILTER card it sets once the starless image is in place) as many times as it was run, and wrote every file it
  was asked for (an extra marked `required`). A script Siril does not find at all stops Siril ("file not
  found"), and the step says where the script comes from. A script that runs a program of its own is given the
  one the app's Siril configuration names (`--exe=`, for StarNet). StarNet.py needs Python packages in Siril's
  own Python (PyQt6, numpy, tifffile, imagecodecs, astropy), which it installs there itself the first time it
  runs, and asks StarNet's site once a run whether a newer StarNet is out (a notice in the log, nothing more).
- **A mask** is applied by the worker after the step (`server/worker/masking.py`), never by what the step
  runs: the result is blended with the image that arrived, through the mask on `in_mask`, white keeping the
  result and black the image as it arrived, or the other way round with the step's "Invert mask"
  (`maskInverted` of the job, `maskJob` in `runners.ts`: "Invert mask" ([generating.md](generating.md))). A
  colour mask counts by the mean of its channels. The mask must be of the image's size, and a step that
  changes the size of the image cannot take one; both are said in words. It is done for every Siril step with
  a line to its mask and for the operations registered as `masked` (RC Astro's tools). A Siril step's script
  may also say what share of its result is kept (`weight` of a `SirilScript`: Remove green noise's amount with a
  neutral type, which Siril applies in full whatever it is told): the result is blended by that one level
  everywhere, with no mask, or by the mask's level times it where one is connected (`result·w + image·(1 − w)`,
  `w` = weight × mask).
- **Survey cutouts** (`server/worker/ops_survey.py`, the Survey gradient's): the one thing the worker fetches
  from the network. The step needs an image of its field from a sky survey, in the image's own projection: the
  runner tells the worker where they are kept (`surveys` in the job's options:
  `<home directory>/.fasterism/surveys/`), and the worker makes a plain tangent projection of the binned image
  from the image's plate solution (its WCS, the distortion fitted away, a fraction of a binned pixel), names the
  cutout by a hash of the survey and that projection, and fetches it from CDS's hips2fits service only if it is
  not kept (the survey's name, the projection and the size: sky coordinates and nothing of the image), in two
  minutes at most, written beside its place and renamed into it once whole. So a field is fetched once, the
  same field cropped otherwise is another cutout (and so is the wider, north-up cutout an image without a plate
  solution is solved against), and the step is as cached as any other: its key is its
  inputs and settings, and the survey is the same image every time. Offline, or with "Download the survey" off,
  a field not kept yet fails the step with why. The directory can be deleted at any time; the cleanup of the
  cache does not touch it (a cutout is some hundreds of kilobytes).
- **Calibrating, registering and stacking** (`server/worker/ops_preprocess.py`) are Siril's sequence commands.
  A set arrives as files in no order, so each operation makes a sequence of them in a directory of its own
  (links named `f_00001.fit` …, which Siril finds by itself), runs the commands, and gives the frames under
  the names they arrived with; all three take FITS files only and say so. Calibrate is `calibrate` with
  whichever of the master bias, dark and flat arrive (or a bias level), cosmetic correction from the master
  dark, dark scaling and the CFA switches; where nothing arrives, no bias level is set and Debayer is off, it
  runs no Siril and passes the frames on as they are ("31 frames passed on as they are: no master bias, dark
  or flat arrives"), as a master that is not connected means "without it" everywhere else. Register is
  `register` with two passes and `seqapplyreg` with the framing of the settings (as the reference, the common
  area, or the centre of gravity; Siril's bounding box, which leaves frames of different sizes for a stack
  that places them, is refused), or, with a reference frame on its port, `setref` and one pass, framed as the
  reference is (a reference that is no frame of the set is put into the sequence for it and not given back);
  the star detection is set first (`setfindstar`). What registration measured of a frame (FWHM, weighted FWHM,
  roundness, quality, background, stars, and whether it was the reference) travels on with the frame as a
  **sidecar**, `<frame>.reg.json`: a line carries files and nothing else, so what a later step needs to know
  about a frame is a file too, and it is part of the frame's identity. Stack is `stack` in 32 bits; where
  every frame has its sidecar it writes Siril's sequence file itself, with those numbers and no transformation
  (the frames are registered already), so that the stack can weigh by them and filter by them, and a weighting
  or a filter that needs them without them is refused with why. The rejection "auto" goes by the number of
  frames: percentile clipping (0.2, 0.1) for fewer than 6, since a clipping by sigma cannot reject anything of
  so few values, the generalized ESD test (0.3, 0.05) from 50, Winsorized sigma clipping (3, 3) between; the
  status line says which. The rejection maps are asked of Siril only while a line leaves their ports
  ("Extra outputs" below). **Empty borders**: a registered frame is exactly 0 where it does not cover the
  reference, and Siril's stack leaves such pixels out of everything, whatever its rejection, normalization and
  weighting (tried with Siril 1.4.4 on frames of one level with a half emptied: the stack there is the mean of
  the frames that have data, and the normalization of a frame half empty is that of its data). So nothing marks
  them otherwise. NaN would not do: Siril passes it into the result wherever a frame has one, unless it weighs
  by noise. **What every frame covers**: so the master holds data wherever any frame reaches, with fewer frames
  (noisier, and it can look darker) towards the edges. After Siril, the stack reads every frame it was given
  and finds the largest rectangle that all of them cover (`coverage.py`: in blocks of 4 pixels, a block covered
  where every frame has data in all its pixels but one; an uncovered patch with covered blocks all round,
  pixels calibration clipped to 0, is no hole, since what a frame lacks reaches the image's edge). It gives
  the master with a sidecar, `<master>.coverage.json`, holding that rectangle and the size of the image, and the
  status line ends with its size ("all cover 6190 × 3960 px of 6231 × 4157"). Frames that the stack's own frame
  filters leave out count too: the rectangle is of every frame that arrives. Auto crop (`ops_tools.py`) takes a
  master's rectangle from its sidecar, where it has one, rather than from where the master is not 0 (its
  coverage and threshold are then not used, its margin is), and crops to what the image and its Others all
  share: a Common crop of every channel's master is so the area every sub of every filter covers. It takes no
  sidecar of an image of another size, as one cropped or scaled since. Its setting "Only what every sub
  covers" (`everySub`, on by default, and shown on the Common crop block) turned off, it reads no sidecar and
  crops every image to where it is not 0: wherever any sub reaches, for a subject that the subs pointed off
  would cut into.
- **The programs** a job is done with are worked out for each job from the settings as they are then
  (`environment.ts`), so a Siril named on the Settings page is the one the next step runs in. Siril is the
  setting `siril.path`, else `SIRIL_BIN`, else where its installer puts it (`server/src/sirilpath.ts`: the
  setting may name the command line program `siril-cli`, the application, or the folder it is installed in).
  **The app's own Python** (`server/src/python.ts`) is an environment in the configuration directory,
  `python/` beside the settings file, made the first time it is wanted from a Python 3.10 or newer of the
  system (`FASTERISM_PYTHON` names one; else the first found on the path and in the usual places) and
  given numpy, scipy, astropy, pillow, sep and opencv-python-headless by pip, which takes a minute or two and
  the network; it never touches that Python's own packages or Siril's, and is given its packages again when
  the list changes. **Siril's configuration** (`server/src/sirilconfig.ts`) is the app's own file too,
  `siril.ini` beside the settings, so that nothing the app does reaches the Siril the user works in. It is
  made once, as a copy of the user's own Siril configuration where there is one (the newest
  `config.<version>.ini`), which brings along what they have set up there. What the user's own names of
  StarNet and the star catalogues (`FOLLOWED`: StarNet's program and its weights, the two Gaia catalogues, the
  directory of astrometry.net) is looked at again each time and taken over where the app's file has none, so
  what is set up in Siril after the copy was made is seen all the same; and where neither names a StarNet and
  `starnet2` is on the path or where its installer puts it, that one is written in. Nothing else of a later
  change in Siril's preferences reaches the copy, and a value the copy has is never replaced. RC Astro's
  command line tool is `RC_ASTRO_BIN`, else `rc-astro` on the path, else where its installer puts it
  (`server/src/rcastro.ts`); a step of one of its tools without it fails with where to get it, and one it has
  no licence for with how to activate it (`server/worker/ops_external.py`), each saying what does the same with
  Siril's own tools and can be swapped in by hand (the standard blocks Linear channel (Siril) and Linear colour
  (Siril) for BlurXTerminator and NoiseXTerminator, Star removal (StarNet) for StarXTerminator): nothing is
  ever swapped in by itself.
- **Pictures** (`previews.ts`): what travels along a line is FITS, mostly linear, which no browser shows. So
  when a step is done (cached or not), every output of it that is one image gets a small JPEG, made by the
  worker's `preview` operation (`server/worker/ops_picture.py`): reduced by a whole factor to 800 pixels at
  most (and a bigger one of 2048, to open in a tab), and given the automatic screen stretch, worked out from
  the whole image, if its median says it is still linear (below 0.05) and the workflow does not say otherwise.
  That is said per output port (`pictureKindOn` in `shared/src/execution/linearity.ts`): a port gives what the
  workflow says of its step, except a mask or a map that a step gives besides its image (an extra output of
  `kind: "unknown"` in `shared/src/tool/outputs.ts`: a stack's rejection maps), which is 0–1 data and is shown
  as it is, never stretched, whatever the step's image is; the stars of a star removal, linear sky as the
  image is, follow the image. The same holds of the outputs of a step run over a set, whose picture is of the
  first image of the set, and of the pictures of the frames of a set, made when they are first looked at
  (`pictureOfFrame`: by the tool of the cache record and the port; a frame of any other set is taken for
  linear if it is dark). A picture that was stretched and may not be now (what the workflow says of its image
  or its port has changed) is made again. Which of a step's pictures were stretched is reported with them
  (`stretched` of a `GenerationStep` and of a `StepRecord`: the ports, from what is kept beside each picture,
  `stretchedPictures`), for the editor to say "Linear" on them; a record from before that was kept gets it
  when the statuses are asked for. A picture is
  `<home directory>/.fasterism/previews/<content hash of the image>.jpg`, so it is made once however many
  steps pass that image on. Sets of files and files that are no image (a stretch parameters file) get none,
  and the worker's `preview` reads FITS only: of a file of another kind (what a JPEG or a TIFF step gives) no
  picture is made. A picture that cannot be made is logged and left out; it never fails a step. Beside it,
  `<hash>.size.json` is the size of the image itself, which the worker reports with the picture, `<hash>.json`
  what was decided of it (stretched or not), and `<hash>.source.json` the file it is of, for what wants a part
  of the image at full size later; a picture without its bigger one, its size or its values is made again the
  next time its step is generated (cached or not). A picture at the image's own size
  (`/api/pictures/<hash>/full`, `fullPictureFile`) is made only when it is asked for, stretched as the small
  one was, and the eight asked for last are kept.
- **The real values** (`values.ts`, `shared/src/picture/`): a picture is 8 bits and, of a linear image,
  stretched, which is right for looking at and wrong for arithmetic. So the same pass of the worker keeps
  three more files under the same hash, for the step editors that sketch what works on a linear image or draw
  a histogram: `<hash>.values.bin`, the image reduced exactly as the small picture is, with its values as they
  are (32-bit floats, a 16-byte header, about 5 MB for a colour image); `<hash>.histogram.bin`, the histogram
  of the image at full size, 65536 levels for each channel; and `<hash>.statistics.json`, the median, MAD,
  minimum, maximum and mean of each channel at full size (the median, the MAD and the mean of the samples
  above 0 and below 1, so that the empty borders registration leaves and what is burnt out do not pull a
  stretch off the sky), with the screen stretch the picture was given (null if none). They are served next to
  the picture (`/api/pictures/<hash>/values`, `/histogram`, `/statistics`) and fetched only when an editor
  asks; and from the three, the first time it is asked for, the health of the image in a few numbers
  (`/api/pictures/<hash>/health`, `previewHealthFile` in `previews.ts`: `measuredHealth` of
  `shared/src/picture/health.ts`, kept as `<hash>.health.json` and removed with them), which is what a step
  says on its picture ("On the canvas" ([generating.md](generating.md))); a picture from before they were kept
  answers 404 there and is made again, like one without its size, the next time its step is generated. Unlike
  the pictures, which are what the library shows of a workflow long after its files are gone, they are kept
  only while a record of the cache names their image (what a step gave or what arrived at one): the cleanup
  removes the rest, and they are made again with the picture when the image is next generated.
  `shared/src/picture/values.ts` reads them, and `shared/src/picture/stretch.ts` has the arithmetic that goes
  with them, the same as the worker's (`server/worker/pictures.py`): the midtones transfer function, the
  automatic screen stretch from median and MAD, and values to the pixels of a canvas, with the stretch applied
  last, as a display stretches what it shows of a linear image and leaves the image linear. In the editor, a
  body that extends `PreviewedStep` gets them for the image arriving on a port (`arrivingValues`,
  `arrivingHistogram`, `arrivingStatistics`: signals, fetched while the preview is open). The live pictures
  beside the steps do not use the reduced values: they work on the whole image at full size
  (`PictureData.whole`, from `regionValuesUrl` over all of it; "Live pictures" ([editor.md](editor.md))), and
  `web/src/app/workflow/steps/picture-values.ts` says how.
- **Real previews** (`realpreview.ts`, the worker's `realpreview` operation in
  `server/worker/ops_realpreview.py`): a job that is not a step. Given a workflow, a step and a part of the
  image, it finds the files arriving at the step without generating anything (from how the last attempt at
  each step upstream ended, and what the cache keeps of it; a step that is read anew every time, Files, is
  read here too), and has the worker read the image, cut the rectangle out of it or reduce it by a whole
  factor (every other image that arrives as one file of the image's size, a mask or a reference, likewise; one
  of another size, or one the tool's entry names as `whole`, a PSF, is given as it is), run on the part the
  very job the step would be (`Runner.job`: the operation, the settings and the options a generation would
  send, so a preview is the step's own arithmetic and nothing made for previewing), and write a JPEG of the
  part before and after, and of any further image the tool's entry names (the stars of a star removal). A
  linear image is shown with the screen stretch of the whole image arriving, the same for every picture that
  is to be compared with "before" (not for what a stretch gives, shown as it is, and the stars without the
  clipping meant for the sky); whether it is linear is what the workflow says, or else what was decided for
  the image's picture. Which tools have one, and in which form, is a table by tool id
  (`shared/src/tool/realpreview.ts`: "A real preview" ([editor.md](editor.md))). The result is kept in
  `.fasterism/realpreviews/<key>/`, the key made of the hashes of the files arriving, the part, the
  settings, the tool's version and revision and its entry, so the same preview again is answered at once; the
  newest 200 are kept, and the directory can be deleted at any time. Previews wait their turn among the jobs
  of the generations, and go before them ("Steps at once"). Of each `session` (a step body on screen) only the
  latest request is worth doing: one that the worker has not started on is taken out of the queue
  (`unlessDropped` of `ImageWorker.run`), one that it is working on is finished and kept, since it is a run on
  a few hundred pixels and its result is there for going back to. Only an explicit stop kills it. A preview of
  a rectangle of 512 pixels takes about a second.
- **Runners** (`runners.ts`): one per tool. Files, Select by header, Match calibration frames, Pick one frame
  (by name or by position; the frame with the most stars is found by the worker) and Coalesce run in Node, and
  so does **Write-up** (see "The write-up" ([generating.md](generating.md))). Everything else is an operation
  of the worker (`inWorker`): the runner says which, and with what. Every Siril tool is the one operation
  `siril`, given the commands its settings make ("A Siril step" above); the app's own tools have an operation
  each, named after them; RC Astro's three are the one operation `rcastro`, given the product (`bxt`, `nxt`,
  `sxt`) and the arguments the step's settings become (`rcAstroArguments` in `shared/src/tool/rcastro.ts`),
  which the worker runs on a link to the image and whose result it gives with the image's own row order;
  Select subframes has a runner of its own (`subframes.ts`: "Subframe selection" ([editor.md](editor.md))),
  which has the worker measure the frames a few at a time and keeps each frame's measurement apart from the
  step's result. A job of a step run over a set (`FlatStep.mapped`) says `map`, the input it maps
  ("The Python worker" above). A tool without a runner says so when generated.
- **Extra outputs** (`shared/src/tool/outputs.ts`): what else a step makes that is worth having leaves on an
  output port of its own: the stars of StarXTerminator and of the star removal (`out_stars`, and its stars to
  screen, `out_stars_screen`), a stack's
  two rejection maps, the starless image and the stars of Reduce stars (as they were split off, `out_stars`, and
  made smaller, `out_stars_reduced`). The table says of each whether it
  is made on every run (`made: "always"`: what the tool makes anyway) or only while a line leaves the port
  (`"read"`: `FlatStep.read` lists the ports a line leaves, to anything), since each costs time and a file of
  the image's size: the runner of Stack sends the ports that are read and the worker asks Siril for its
  rejection maps only then, StarXTerminator is told to write its stars only then, and the star removal's
  StarNet.py is asked for each stars image only then (`--masks=`). Connecting a port that
  is made for a line makes the step another step to the editor: its fingerprint names the extras it makes
  (`extrasMade` in `shared/src/execution/fingerprint.ts`), so it is no longer generated as it is now. A mask
  or a map (`kind: "unknown"`) is of no kind for linearity (`linearityOn`), and its picture is shown as it is
  (`pictureKindOn`, "Pictures" above); stars and a starless image are of the kind of the result. The other
  outputs of the Siril tools that give several images (the channels of a channel extraction, the four of Split
  CFA channels, Hα and OIII) are ordinary ports, written by the commands themselves and named in the script
  (`extras` of a `SirilScript`).
- **What a run measured** (`shared/src/execution/results.ts`): the numbers that say how a run went are handed
  back by the worker's operation with its outputs (`results` beside `outputs` in the job's answer), kept in
  the cache record as `results` if they are a step's results (`isStepResults`: `inWorker` in `runners.ts`;
  anything else is dropped, never a failed step), and come with the step's status like its status line.
  Register gives, for each frame, whether it was registered and its FWHM, roundness, stars and background as
  Siril's sequence file has them, and the reference frame (`registration`); Stack the rejection as Siril names
  it, the share of pixels rejected low and high per channel, how many frames were stacked of how many, and the
  background noise of the result, picked out of what Siril said (`integration`); Sky matching the frame whose sky
  the frames were given and whether it chose it, and for each frame per channel its transparency (null where it
  was not measured), the least and greatest of the sky surface taken off and the residual, and the frames left
  out with why (`skymatch`); Measure PSF the FWHM, along and across the major axis, that
  axis's angle, the profile with its beta, and the stars (`psf`); Auto crop the image's size and the edges it
  kept (`autocrop`). Select subframes keeps results of its own kind (`subframes`: every frame's measurements,
  weight and decision), made by its runner. A step of a Siril tool mostly hands back none and has no status
  line of its own, and a step run over a set has none either (one run on each image). Two do: a colour
  calibration of one image (`pcc`, `spcc`) gives the factors it multiplied red, green and blue by and the
  stars it had them from (`colour-calibration`, picked out of what Siril printed: `calibration_found` in
  `ops_siril.py`), and says them in its status line ("64 stars: red × 1.000, green × 0.774, blue × 0.658");
  and a generalised hyperbolic stretch with its automatic settings says what it found, which the runner works
  out with the commands from the image's statistics (`message` of a `SirilScript`, `automaticSummary` in
  `shared/src/tool/ghs.ts`): "symmetry point 0.000187 (the sky), strength 8.212: the sky to 0.25", or
  "black point 0.000455, 2.8 σ below the sky"; a sky too dark for the target is stretched as far as the step
  goes, strength 10, and the line says "the largest there is, and the sky still short of 0.25". Where the
  images of a set are given different commands, no line is said.
- **Progress**: a runner may call `context.progress(message)` while it works ("Measuring frames: 40 of 312");
  that is the step's status line in the history until it is done (Select subframes, between its batches).
- **Open in Siril** (`open.ts`, `POST /api/pictures/open`): the image a picture is of shown in Siril itself,
  the application with its windows ("Open in Siril" ([generating.md](generating.md))). It is the one thing
  that starts the user's own Siril, and nothing comes back from it. Nothing is generated for it: the file is
  found by the picture's id as the `/full` picture's is.

**How long things take** (measured in November 2026 with Siril 1.4.4 on an 18-core Apple silicon machine,
frames of 26 megapixels from a mono camera): Siril starts in about a third of a second; calibrating 5 frames
takes 1 to 2 seconds, registering 5 about 2, stacking 100 bias frames about 3; BlurXTerminator 6 to 8 seconds
and NoiseXTerminator about 6 on one image through RC Astro's tool, StarNet through StarNet.py about 10 at a
stride of 512 (20 at 256), Siril's NL-Bayes denoising about 3.5 and its Richardson-Lucy deconvolution with a PSF
from the stars about 6 (ten iterations); Sky matching 54 frames in about 9 seconds and 11 in about 3; and a whole three-channel
narrowband workflow of about 95 steps, generated from an empty cache with 4 steps at once, 2 minutes 15
seconds to 2 minutes 45.

**To add a tool's execution**: a runner in `runners.ts`, and for work on pixels an operation in
`server/worker/` (a module that `ops.py` imports); a Siril tool needs only its commands (`shared/src/tool/sirilscript.ts`). Raise the
tool's entry in `TOOL_REVISIONS` (`shared/src/tool/revisions.ts`, which says when) whenever a change of the
app would make it give different output for the same input.
