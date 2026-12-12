# Tools

Every step of a workflow is executed by exactly one tool (`shared/src/tool/`), and the tool defines the step's
ports and its settings. A tool is plain data: its `fields` say what the editor shows by default (label, type,
range, enum options, table columns), and the static type of a step's `params` and the validator for them are
both derived from those same fields. `StepNode` is therefore a union with one member per tool, told apart by
`tool`; a workflow that uses a tool this build does not have is not a valid workflow here.

| kind | id | what it is |
|------|----|------------|
| `siril` | `tool_siril_<command>` | a step that is Siril commands on an image: it is loaded, the commands are run, the result is saved. 42 of them, in `shared/src/tool/siril.ts` ("The Siril tools" below) |
| `custom` | `tool_app_<name>` | anything else the app does, in `shared/src/tool/custom.ts` ("The app's own tools" below) |
| `composite` | `tool_app_composite` | a step whose `params` are a whole sub-workflow: its own copy of a graph and layout |

All of them are written by hand and compiled in (`shared/src/tool/registry.ts`: `allTools`, `fieldTools` for
those whose steps hold settings, `sirilTools`, `findTool`, `toolById`): nothing is read from the programs
installed on the machine, so every installation has the same tools, the editor and the tests among them, and a
tool that needs a program that is not there (StarNet, RC Astro's tool) is a step that fails with why when it
is generated. What is costly to work out from the tools is worked out once and kept (`withTools`).

A port carries one file or a set of files (`file`, `fileset`), never anything else; a step's outputs are meant
to be cached, keyed by its input files, its settings and its tool's `version`. A `file` input takes one edge
from a `file` output (but for a mappable one: "A step over a set, frame by frame"). A `fileset` input takes
any number of edges from outputs of either kind and receives them all as one set. A set has no order and no
duplicates: before it is hashed or handed to a tool its files are sorted by content hash, and a file that
arrives twice is in it once. A tool that needs one particular file (a reference frame) takes it on a `file`
input of its own.

**The Siril tools** (`shared/src/tool/siril.ts`) follow one convention. `in_image` is the image the commands
are run on, and takes a set too; what the commands leave loaded leaves on `out_image`. A tool that can be kept
off part of the image has the mask port, last, and with it "Invert mask" (`shared/src/tool/mask.ts`): the
worker blends the result with the image that arrived through the mask, and Siril never sees it ("A mask"
([engine.md](engine.md))). A tool's `command` is what its layout, its help and its card in `knowledge/tools/`
are filed under: the Siril command it is for, the main one where it runs several (LRGB combination is filed
under `lrgb` and runs `rgbcomp -lum=`). Where a step has an editor of its own that draws its result live (the
stretches, Remove green noise, Crop, the combinations), the settings are the command's arguments, named in
words and with Siril's own values (the Generalised hyperbolic stretch's `stretch`, `strength`, `colourModel`,
`channels`, `clipMode` are `ght`/`modasinh`/`linstretch`, `-D=`, `-independent`/`-human`/`-even`/`-sat`,
`R`…`GB`, `-clipmode=`: `shared/src/tool/ghs.ts`), and the editor's arithmetic reads them as they are. Every range and default was tried against Siril 1.4.4.

| category | tools (the commands each runs) |
|----------|--------------------------------|
| Stretch | Generalised hyperbolic stretch (`ght`, `modasinh` and their inverses, `linstretch`), Histogram transformation (`mtf`), Auto stretch (`autostretch`), Auto generalised hyperbolic stretch (`autoghs`), Arcsinh stretch (`asinh`) |
| Background | Background extraction (`subsky`) |
| Colour | Photometric colour calibration (`pcc`), Spectrophotometric colour calibration (`spcc`), Remove green noise (`rmgreen`), Saturation (`satu`), Linear match (`linear_match`), Remove purple fringing (`unpurple`), Invert (`neg`), Colour correction matrix (`ccm`) |
| Channels | Channel combination (`rgbcomp`), LRGB combination (`rgbcomp -lum=`), Channel extraction (`split`), Extract Hα (CFA) (`extract_Ha`), Extract Hα and OIII (CFA) (`extract_HaOIII`), Extract green (CFA) (`extract_Green`), Split CFA channels (`split_cfa`), Merge CFA channels (`merge_cfa`) |
| Noise reduction | Denoise (NL-Bayes) (`denoise`), Median filter (`fmedian`), Edge-preserving filter (`epf -guided`), Gaussian blur (`gauss`) |
| Sharpening | Deconvolution (`makepsf`, then `rl`, `sb` or `wiener`), Wavelet sharpening (`wavelet`, `wrecons`), Unsharp mask (`unsharp`), Local contrast (CLAHE) (`clahe`) |
| Stars | Star removal (StarNet) (`pyscript StarNet.py`: "StarNet, a script of Siril's" below), Synthetic stars (`synthstar`), Unclip stars (`unclipstars`) |
| Geometry | Crop (`crop`), Rotation (`rotate`, `rotatePi`), Mirror (`mirrorx`, `mirrory`, `rotatePi`), Resample (`resample`), Binning (`binxy`) |
| Cosmetic | Cosmetic correction (`find_cosme`, `find_cosme_cfa`), Remove banding (`fixbanding`) |
| Astrometry | Plate solve (`platesolve`) |
| Pixel math | Pixel math (`pm`; with an expression for each channel, or images of one channel and of three, `split`, a `pm` for each channel and `rgbcomp`) |

**What the commands are** is `sirilScript` in `shared/src/tool/sirilscript.ts`: from a step's settings and
what is known of the images that arrive (`ScriptContext`: the inputs with a line, the size and channels of the
image and of the images on the other ports (`others`, which Pixel math goes by), and its statistics for the one tool that asks, `needsStatistics`: the stretch whose black point, or
symmetry point and strength, are found from the image) it makes a `SirilScript`, and nothing there runs
anything or reads a file. A script is `lines`, run after the image is loaded (a line that starts with `#` is a
remark); `load: false` for a tool that has no `in_image` (the combinations, Merge CFA channels); `result`, the
file its commands wrote as `out_image` where that is not what is loaded at the end (`result.fit` from
`rgbcomp -out=`, `Ha_image.fit`); `staged`, the names the images of some ports are put in the directory under
(Pixel math's I1, I2 …); and `extras`, the files the commands leave in the directory, by the output
port each leaves on (the three channels of an extraction, `starmask_image.fit` for the stars). How the lines
are run is "A Siril step" ([engine.md](engine.md)). Everything is as Siril 1.4.4 was found to take it, which
is not always as its help says: an angle of rotation from 0 to 360 and never 0, the centre of a plate solution
before any option, `rmgreen` leaving the image alone with a mask type unless its amount is said (and applying
a neutral type in full whatever amount is said: the step's amount of a neutral type is then the script's
`weight`, the share of Siril's result the worker keeps, the image as it arrived making up the rest, the same
in every pixel and multiplied with the mask's where one is connected: "A mask" ([engine.md](engine.md))), the lower tolerance of `-bgtol=` without its sign, an
intensity (`-B=`) of `ght` from 0 and not from −5, `ght` refusing `-D=0`, `-sat` with some of the channels and
`linstretch` with `-human` or `-even`, a luminance of some of the channels asked for with `-human` weighted
evenly, `asinh` taking `-clipmode=` as it pleases (clip, rgbblend and globalrescale all cut off at white,
rescale returns the image unchanged: the step does not offer it), `wavelet` counting what is left over as a
layer. Where Siril cannot do what the settings ask (a black point of 1, a midtones balance of 0 or 1
of a histogram transformation, a crop that adds pixels), or an image the commands need does not arrive,
`sirilScript` throws an Error that says what to change, and that is what the step fails with. A script that
has nothing to do (a rotation by no angle, a stretch of strength 0, an amount of 0) has no lines: the image is
loaded and saved as it is. What Siril has no argument for is made of several commands: a weight of a
combination's channel other than 1 is a copy multiplied by it first. Where Siril itself applies a setting
otherwise than it is asked (a luminance of some of the channels, linstretch with a luminance model), the step
writes what Siril will do (`appliedTo` in `ghs.ts`), and its editor says so beside the setting. A crop's top and the sense of a rotation are those of the image as the app shows it ("Which way up"
([engine.md](engine.md))).

**StarNet, a script of Siril's.** Siril's own `starnet` command is not made for StarNet 2.5 and later (and is
to go in Siril 1.6), so the star removal runs StarNet.py, the script StarNet's authors keep for Siril, which
Siril finds among the scripts of its repository: `pyscript StarNet.py --linear|--no-linear --stride=N
--upsample|--no-upsample --protect-highlights|--disable-highlights-protection --masks=…` on the loaded image,
which it leaves starless (`starnetScript` in `sirilscript.ts`; Reduce stars has its runner make the same
line, at a stride of 512 and with no stars image). Every option is said, so that nothing saved in the script's
own window decides, and the worker adds `--exe=` with the StarNet the app's Siril configuration names. The
stride is 512 unless changed (StarNet's authors default to 256): on a master of 26 megapixels it takes about 10
seconds where 256 takes 20, and the starless image differed by an RMS of 0.000002, without seams. The stars
come out on two ports, each made only for a line from it (`made: "read"`, "Extra outputs" ([engine.md](engine.md)),
passed to the script as `read` of the `ScriptContext`): Stars, the image less the starless one (`--masks=subtract`,
`subtract_mask_image.fit`), and Stars, to screen, what screened onto the starless one gives the image
(`descreen`, `descreen_mask_image.fit`). How a failed script is told from one that did its work is "A script of
Siril's own" ([engine.md](engine.md)). The setting ids are those of the steps saved before (`stretch` for
`--linear`, `upscale` for `--upsample`).

**The app's own tools** (`shared/src/tool/custom.ts`):

- choosing among files, done in Node with nothing but the files' headers: Files (the image files of a folder;
  one that is not an absolute path is inside the home directory), Select by header, Match calibration frames,
  Pick one frame (by name, by position, or the one with the most stars, which the worker finds), Coalesce file
  and Coalesce file set;
- a whole stage of preprocessing each, on a set of frames: Calibrate, Register and Stack, which are Siril's
  sequence commands, and Sky matching and Select subframes, which are the app's own arithmetic in Python
  ("Calibrating, registering and stacking" ([engine.md](engine.md)); `server/worker/ops_skymatch.py` and
  `server/worker/ops_subframes.py` say how theirs is done);
- **A JPEG or PNG given to a Siril step** is given to Siril as a FITS file of 32-bit floats, which the worker
  writes (`write_picture_as_fits` in `server/worker/fitsio.py`, from `stage` in `ops_siril.py`): Siril saves an
  image it loaded from such a picture in the picture's 8 bits, whatever it was told to save in, and what it
  worked out between 0 and 1 is cut down to whole numbers there, so the result was black;
- arithmetic of the app's own on one image, in Python: Auto crop, Lightness mask, Background mask, Blend images, Reduce stars (StarNet through StarNet.py, run by Siril, or, with "Separate the stars with" on StarXTerminator,
  `rc-astro sxt` for its starless image alone (`starless_by_sxt` in `ops_external.py`; Linear input is then
  neither shown nor followed, `reducesWithStarX`), and the narrowing of each
  star; besides the image it gives the starless image, the stars as they were split off and, on Reduced stars,
  `out_stars_reduced`, the narrowed stars in the colour asked for: the layer that screened onto the starless
  image gives the image, and so the one to give the Stars input of a stretch of the starless image) and Measure PSF;
- and where Siril has no command that does what a workflow needs, the app's own arithmetic, written from first
  principles: Background model (`server/worker/ops_background.py`: a spline or a polynomial fitted to grid
  samples of the sky, kept off the subject by a sky mask, or the polynomial of the lowest degree beyond which
  one more takes less than a quarter off the samples' scatter, with a status line that says how much of the
  faint subject the model takes beyond a plane; Siril's `subsky`
  takes no mask and rejects the samples of the bright side of a strong gradient), Linear match (robust) and Background
  neutralization (`server/worker/ops_linearfit.py`: the line of least absolute deviation,
  where Siril's `linear_match` fits by least squares, which the noise of a faint master flattens, its status
  line also giving the slope fitted on the subject alone and saying when the sky decides the line; each channel
  less the median of its sky in a region, which Siril's Pixel math cannot take);
- Bring to a level (`server/worker/ops_linearfit.py`): the image times one factor, so that a level of its
  histogram (the brightest 0.1 % by default) lands on a set value: the stars a star removal separated, put on
  one level before a stretch of their own, so that its settings hold from one image to the next;
- Flatten large scales (`server/worker/ops_flatten.py`, the arithmetic `shared/src/tool/flatten.ts`): a
  starless image less a share of its large scales (less their median, so the sky keeps its level), the large
  scales block means 16 to a sigma, blurred with mirrored edges and read back bilinearly, made the same way by
  the worker and by the live picture (on the page from the whole image, kept per blur; the picture's pixels placed
  in the whole image when zoomed in: `ValuedPicture.place`). For the starless image of a star removal: with
  stars, the blur spreads each into a disc that leaves a dark hole once taken out;
- Colourize (`server/worker/ops_colorize.py`, the arithmetic `shared/src/tool/colorize.ts`): a greyscale image
  given one hue and saturation, every pixel's luminance kept, the brightest fading to white at the same
  luminance rather than clipping a channel; of a colour image, its luminance. It makes three channels of one,
  so its live stage says so (`StageRequest.channels`, `web/src/app/workflow/steps/sketch/stages.ts`), and a
  step after it in a chain is drawn on three;
- Survey gradient (`server/worker/ops_survey.py`): the gradient of a plate-solved linear image found against a
  sky survey of the same field, for nebulosity that fills the frame, where no sample of the sky can say what
  the gradient does under it. The image is fitted as a curve of the survey (degree 2) plus a cubic B-spline
  surface with a knot every "Gradient scale" pixels, together over the whole frame and robustly, on the image
  binned to about 800 pixels across with the stars taken out; the surface is taken out at full size. The survey
  (the DSS2 red or blue plates, both, IPHAS Hα, or the Northern Sky Narrowband Survey's Hα, OIII or SII, north
  of −16°, whose OIII and SII lack what is broader than about 3°; the blue plates do not stand for OIII; or "By
  the filter": the filter's settings, which a block's filter choice writes, choose it, `surveyOf` in
  `shared/src/tool/custom.ts`, a narrowband filter's own NSNS line, a broadband one the DSS2 plates of its colour,
  NSNS Hα with no filter; the runner gives the worker the survey chosen) is a cutout in the image's own projection from CDS's
  hips2fits service ("Survey cutouts" ([engine.md](engine.md))); an image without a plate solution is solved
  against a wider cutout of the red plates first, star for star, from the pointing and the pixel scale its header
  gives, and the solution goes on in the result's header. "Flatten the subject's large scales by" gives that
  share of f(survey) to the gradient (the surface fitted again to the image less the rest), as a correction whose
  reference is scaled by photometry does. With an image on Reference (`in_reference`: of the same field,
  registered to this one and of its size), that image is the reference in place of a survey, binned and starless
  as a cutout is, and nothing is fetched or solved: for OIII, the gradient-corrected Hα of the same frames, so
  that the OIII glow where Hα glows is kept and what is smooth and not in Hα goes with the gradient. A failure
  that no setting of the step mends (no network, no solution, a field the survey does not cover) names the
  Background model as the other way, and nothing is swapped for it by itself. It works from first principles: the gradient is the
  large scales of the image less a reference image of the same sky;
- the tools of another maker: BlurXTerminator, NoiseXTerminator and StarXTerminator are RC Astro's, run
  through its command line tool (`rc-astro bxt`, `nxt`, `sxt`), with the settings named after what that tool
  calls them in full (it describes its own parameters: `rc-astro bxt --json`) and turned into its arguments by
  `rcAstroArguments` (`shared/src/tool/rcastro.ts`);
- Curves, Siril's Curves dialog, which has no command: its settings are the dialog's (one curve, cubic spline
  or linear, red, green and blue switched on or off) and it is run as Siril's `pm` ("Curves is Siril's `pm`
  too" below);
- what a workflow ends in: JPEG, TIFF and Write-up ([generating.md](generating.md));
- and the plumbing of composites: Input, Output, Image to display and Status to display (below).

**A step over a set, frame by frame.** A `file` input may be *mappable* (`mappable: true` on the port,
`shared/src/tool/definition.ts`): it takes one file or a set, on any number of lines, as a `fileset` input
does. One line that carries one file is one file; anything more is a set, of all that arrives together (two
files on two lines, a file and a set, several sets), which is a set as any other: no order, no duplicates.
With one file the step is run once, as any step; with a set it is run on each file of the set in turn, with
the same settings and the same of every other input (a mask, a reference, a PSF: those take one file each,
shared by every frame), and **every** output of the step gives a set, one file for each, its extra outputs
included (the stars of a star removal, the four images of Split CFA channels). Only one input of a tool can be
mappable: sets have no order, so two of them could not be paired file by file. The `in_image` of every Siril
tool is mappable (the combinations and Merge CFA channels have none), and so is that of the app's JPEG, TIFF,
Lightness mask, Background mask, Reduce stars, Measure PSF, Curves and RC Astro's three (and Image to display, which shows the first image of a set). Whether a step is run once
or over a set is decided from the workflow, never from how many files arrive: what matters is the *effective
kind* of what the lines into the port carry (a set, where there is more than one line), worked out from the
ports' own kinds all the way up the graph, through composites too (`shared/src/workflow/kinds.ts`). A set of
one is still a set, and a step run over it gives sets of one. The plan says so on each flat step
(`FlatStep.mapped`), and both its fingerprint and its cache key say `over` the input it maps.

A composite's input that feeds only inputs that take a set, one of them by being mappable, is mappable itself:
a set given to it outside is run over inside. A composite's output gives a set when what is connected to its
Output step inside does. So the steps after one run over a set are given sets: a mappable one is run over the
set in turn, a `fileset` input takes it, and a plain `file` input does not. Such a line is not drawn
(`connectIssue`), but a line that fitted when it was drawn stops fitting when a set is then connected upstream
of it: it is not taken away, it is a mistake drawn on the line with why (`kindMisfits`), and the step it ends
on cannot be generated (`flatKindIssues`, which the engine goes by as by the linearity rules). The document
stays a valid workflow; only a line from a port that is itself a `fileset` into a non-mappable `file` input is
invalid. The canvas draws each port as what it carries: a set has a ring round its dot, and a mappable input a
dashed one while it is given one file. A step's picture, and its real preview, show the first image of the set
(labelled so on the picture). Per-frame caching is not done: a step over a set is one job with one cache key,
so one frame more runs the whole set again.

**Empty inputs.** A step cannot work on nothing, and that is not an error: a step whose required input
receives nothing (nothing is connected upstream, or a set arrives with no files in it) does not run and gives
nothing on every output. A `file` input that is fed by such a step counts as unconnected, so an optional one
(a master flat) is simply absent. This is what lets a block with an optional input contain the whole chain for
it: without flats the Channel block's flat steps all give nothing and the lights are calibrated with the dark
alone, and with no master at all Calibrate passes the frames on as they are (`calibrate` in
`server/worker/ops_preprocess.py`, unless a bias level or Debayer gives it something to do). It is a rule of execution, for every tool, not something a step or a workflow is marked with. Where a
workflow should use something else instead of nothing, it says so with **Coalesce file** /
**Coalesce file set**: up to eight optional inputs, and the output is whatever arrives on the first of them
that has anything (the Channel block's 'Reference frames', or else its own frames).

**Nothing picked.** That a step was given nothing, or gave nothing, is not wrong in itself, but inside a block it
is easily missed: the steps after are skipped one by one, and Calibrate goes on without a master that never
came. So the last attempts at the steps are read together (`attemptWarnings` in
`shared/src/execution/warnings.ts`, from how each ended and how many files it gave on each output) for two cases:
a Select by header that was given files and picked none (its filter, or an "Other keywords" row that a copied
workflow brought, matches none of them), and a Calibrate whose "Master flat" has a line and to which no master
flat arrived ("calibrated without flats"). Each is a warning on the step's status line, said in the way of
nothing, as the warnings of the kinds are ("A step on screen" ([editor.md](editor.md))), and also on every
composite the step is inside of, whatever its "Status to display" names: the Channel block says that its flats
were all left out. The assistant's `status` and `generate` say the same (`WARNING:`). An attempt remembered
from before files were counted, or a source with no attempt as it is now, gives no warning: what is not known is
not warned of.

**Ports shown as they come into use.** A few steps have room for more of something than is usually needed: the
images of a blend (A to H), the choices of a Coalesce (eight), the channels of a Common crop (eight). The
number of ports is not dynamic: they are all ports of the step, written in the tool's definition or, for a
composite, placed inside it, and the rules of lines, the engine, the cache keys and the files know nothing
else. What changes is which of them a step *shows* (`shared/src/workflow/shown.ts`, which the canvas's `ports`
goes by, so the router and a line being dragged see the same). An input marked `progressive` (`definition.ts`)
is shown once a line ends on it or on the input before it, so a run of them shows the ones in use and one
more: a blend shows A and B, C once B has a line, D once C has. On a composite the mark is the Input step's
setting "Shown once the port above is in use". An output of a composite is not shown while it can give nothing
because of an input that is not shown (`idleOutputs`: by "Empty inputs" above, a step whose required input
receives nothing gives nothing, through composites inside too), so the "Cropped 4" of a Common crop comes with
its "Image 4" and nothing has to say that the two belong together. A port with a line is always shown; an
output that could give nothing even with every input there is no less shown for that. The assistant is told of
all the ports, and may connect one that is not shown: it is shown from then on. A step body that has a setting
for each such input shows it while the input has a line (the weights of a blend,
`web/src/app/workflow/steps/blend/blend-step.ts`). A new step is given room for two ports to come, and for
what its body shows with each (`portRows` and `PORT_SETTING` in `span.ts`: "Rows and spans"
([canvas.md](canvas.md))). To give a tool such a run: mark the inputs after the ones always needed, in the
order they fill, and make them optional.

**Second images.** A step's images are files, each arriving on a port of its own, and what a command calls
another image is the port it arrives on: in the directory a Siril step is run in, every image but the one
worked on is `<port id>.fit`, so Linear match is `linear_match in_reference`, a PSF that arrives is
`makepsf load in_psf`, the guide of the edge-preserving filter `-guideimage=in_guide`, a combination
`rgbcomp in_r in_g in_b` and Merge CFA channels `merge_cfa in_cfa0 …`. A setting that is in the way of an
image that arrives is not shown while it does (the PSF settings of Deconvolution with a line to its PSF: a
condition on the port in its layout, below). LRGB combination takes its colour from a colour image (`in_rgb`)
or from R, G and B, and says so when it is given both or neither. A channel of a combination that nothing
arrives on (Channel combination, and R, G and B of LRGB combination: optional ports, of which one at least must
have a line) is black: the script makes `black.fit`, the first channel that does arrive less itself (`isub`: Siril's `fmul` takes no 0, so a weight of 0 is
made the same way), and gives it to `rgbcomp` in that channel's place (`channelFiles`). Pixel math names its images as Siril's PixelMath dialog does, I1 … I10: I1 is
the image on `in_image`, I2 … I10 arrive on `in_i2` … `in_i10`, and its script stages each under its name
(`staged` of the script: I1.fit, I2.fit, read by `pm` as `$I1$`), not as `<port>.fit`.

**A stretch's stars** (`shared/src/tool/stretchstars.ts`). The Generalised hyperbolic stretch, Histogram
transformation, Auto stretch, Arcsinh stretch and Curves have a second input, Stars (`in_stars`, optional), and a
second output, Stars (`out_stars`): the stars a star removal took out of the image on `in_image`, given the curve
the image is given, so that a stretch of the stars of their own, with settings to tune and a level that follows the
masters, is not needed. The stars on the port are what screened onto the image gives it with its stars (`out_stars`
of a star removal is as good on a linear image, whose sky is near 0). The step applies its curve f to the image I as
ever, and the same curve, with the same numbers (those an automatic setting found from I), to the image with the
stars screened on, U = 1 − (1 − I)(1 − T); what leaves on Stars is what screened onto f(I) gives f(U), 1 − (1 −
f(U)) / (1 − f(I)) in each channel. So a chain of stretches each given the Stars of the one before passes them on
exactly, and a screen blend at the end gives what the chain makes of the image with its stars. **Stretch only
luminance** (`starsLuminance`, shown while a line ends on Stars: a port condition in its layout) keeps the colour
the stars arrive with instead: they are brightened by what the curve does to the mean of the channels, and a
pixel that goes above white is scaled down whole. The script of such a step says `stars` (`withStars` in
`sirilscript.ts`, also for Curves' `pm`), and the worker does it ("A Siril step" ([engine.md](engine.md))). What
cannot be done is refused with why: a step run over a set (the stars are of one image), and the generalised
hyperbolic stretch's "Rescale the whole image" with a luminance model (`starsProblem`: its scale is the brightest
pixel of the result, which the stars change). Auto stretch's curve is found by Siril in the image, and the stars are
given the one Siril says it applied. Auto generalised hyperbolic stretch has no stars ports: the symmetry point
Siril finds for it, sometimes below 0, is one no command takes. Of the stars of a stretch given both, the workflow
says its image is starless and its Stars are stars (`shared/src/execution/stars.ts`).

**Pixel math is Siril's `pm`.** The expressions are those the editor checked (`shared/src/tool/sirilpm.ts`):
the spaces taken out, the parameters put in as Siril's dialog puts them (Siril's command line has no
parameters), and each image named as the file it is staged as, `pm "$I1$*0.5+$I2$*0.5"`, with `-rescale low
high` where Rescale is on. That is one `pm` where there is one expression and the images it names are all of
one channel or all of three: Siril refuses them mixed, and its command line has one expression for every
channel. Otherwise each colour image named is split into its channels (`load I2`, `split I2_r I2_g I2_b`), each
channel of the result is a `pm` of its own naming that channel's file of each colour image and an image of one
channel as it is (`save pm_r` …), `rgbcomp pm_r pm_g pm_b -out=pm_rgb` puts them together, and with Rescale
one more `pm "$pm_rgb$" -rescale low high` maps all three channels at once, as Siril's dialog does. The
statistics in an expression (`med(I1)`) are Siril's to put in: the command names their images as files too,
and Siril works them out for each channel. What `pm` writes is kept as it is, values that are no number and
above 2 included: the app reads such a file with what is no number as 0, and a file whose samples go above 2
divided by 65535 (`server/worker/fitsio.py`), which the step's live picture says. With Rescale and samples that are no number, Siril takes
the extremes from only part of the result (its maximum and minimum are C macros a NaN resets, run on several
threads), which neither the picture nor anything else can follow: the picture says so.

**Curves is Siril's `pm` too.** Siril's Curves dialog (`src/filters/curve_transform.c` of Siril 1.4.4, read
from the program, as the dialog cannot be run from a script) draws a natural cubic spline through the points
(the second derivative 0 at both ends, the usual tridiagonal system) or straight lines between them, keeps
the curve at the first point's height below it and at the last one's above it, and cuts a spline off at 0
and 1 where it swings past them; that is all its clamping is. `shared/src/tool/curves.ts` works out the same
pieces and writes the curve as one expression (`curveExpression`): nested `iif`s choose the segment, the
first whose end is not below the value (`iif(I1<=x1,P0,iif(I1<=x2,P1,…))`, as `iif` takes its first value only
where the condition is above 0), each segment its polynomial in Horner's form with the image repeated in it,
`min(max(…,0),1)` round a spline, and `iif(I1>xn,yn,iif(I1<x0,y0,…))` round all of it. The step is then a
Pixel math step of those settings (`curvesScript` in `shared/src/tool/curvesscript.ts`, the `pm` builder):
one `pm` where every channel is curved, the split, a `pm` for each channel (`$I1_g$` for one left alone) and
`rgbcomp` where some are not. It is run by the worker's "siril" as a Siril tool's commands are (`scriptRunner`
in `server/src/engine/runners.ts`). What Siril makes of that expression is what the dialog makes of the
curve, to a unit in the last place of a 32-bit float (the dialog's fused multiply-adds and its lines' 32-bit
subtraction), and the live picture works the expression out exactly as `pm` does (`curveTransfer`).

**Long lists of settings are laid out** by data per tool (`shared/src/tool/layouts.ts`: `PROCESS_LAYOUTS` for
the Siril tools, by the tool's command, and `TOOL_LAYOUTS` for the app's own, by tool id; `processLayout` in
`shared/src/tool/layout.ts`, which says what each part means and reads it, finds either): which settings come
first (`essential`), the headings for the rest (`groups`), what applies only with another setting's value or
with a line to a port (`when`), what is never shown and why (`hidden`), and shorter names or sliders for
single controls (`names`, `sliders`). A tool is there when it has more settings than a step shows at once, or
a setting that means something only with another one's value (of the app's own: Calibrate, Register, Stack,
BlurXTerminator, NoiseXTerminator); a tool without a layout lists its
settings in the order it has them (the first eight, `UNARRANGED_SHOWN`, are what a new step is tall enough
for). A step lists all that applies, and its rows decide how much of that is in sight. It
is a matter of the view alone: a setting that is not shown keeps its value, and fingerprints, validators and
saved workflows know nothing of it ("A step on screen" ([editor.md](editor.md))). What a setting and the
values of a choice are called is written in the tool's definition, so a control says the same wherever its
field is shown, and what a setting means, for the person at the editor, is its help (`shared/src/tool/help/`,
one file per tool, gathered in `index.ts` by `node scripts/help-index.mjs`; `node scripts/help-coverage.ts`
says which settings have none).

As much as possible about a composite is read from the sub-workflow inside it rather than stored next to it.
Its ports are the Input and Output steps placed inside: one port per such step, in layout order, named after
the step's `label` setting (or the port it is connected to), with the kind of what it is connected to (and
`progressive` where the Input step says so: "Ports shown as they come into use" above); one Input connected to
several interior steps is one port that feeds them all. The only thing stored besides the graph and layout is
`promoted`: which interior settings the composite shows as its own (the values stay in the interior steps). A
promoted setting whose targets each name a part of a filter (`of`: `name`, `wavelength`, `bandwidth`,
`narrowband`, `spccName`, or `filter` for the filter choice of a composite inside) is a **filter choice**: its
control offers the user's filters from the app's settings (`shared/src/filters.ts`), and choosing one writes
that filter's values into the targets. It too stores nothing else: it shows the filter whose values the
targets hold.

What the composite step shows of itself once it has run is said by two more steps placed inside, which are not
ports of the composite: **Image to display** takes one image, and **Status to display** takes any number of
connections and stands for the status line of each step connected to it (the line a step reports about its
run, "86 of 131 frames registered"; the files on that connection are not used). `compositeDisplay` in
`ports.ts` reads them: the image of the first Image to display step in layout order (without one, the image
leaving through the composite's only Output step, unless that port says it is no image), and every status
source. Like Input and Output steps, they belong only inside a composite, and like them they do nothing
themselves: they are not steps of any plan and the engine never sees them (`flatten` in `plan.ts` leaves them
out). Generating one, or the dot on one, means what is connected to it.

A promoted setting is a list of `targets` (interior step + field) and an optional label, and is shown on the
composite step as one control. With several targets it is one setting for a value that must be the same in
several places: the Channel block's Filter selects both the lights and the flats. The control is built from
the targets' field definitions merged into one that accepts only what each of them accepts (same type; the
common range of numbers, the common options of enums), it shows the first target's value, and a change
(`setPromoted` in `edit.ts`) is written to every target. If the targets hold different values the step says
so, and the next change makes them agree. See `shared/src/workflow/promoted.ts`.

**A parameter of a Pixel math step is a setting too.** The step holds its parameters as one text
(`g=3, k=0.35`, Siril's), and a target that says `parameter` (`{ node, field: "parameters", parameter: "g" }`)
stands for that one number in it: the composite shows a number (`parameterConstants` in
`shared/src/tool/sirilpm.ts` reads it), and a change writes it back into the text, the rest of which stays as it
was typed (`withParameterValue`). Only a parameter whose value is a number can be shown this way, not a piece
of formula (`f=(1+I2)`), and one that is taken out of the parameters is no longer shown (`standingPromoted`).
Inside the composite, under the parameters of the step, each such parameter has the toggle and the box for its
name that a setting has (`HoistRow` with `parameter`).

**A promoted number can say the ends of its slider** (`range: { min, max }` on the promoted setting): the
composite then shows it as a slider between them, whatever its step shows it as, and a constant, which has no
range of its own, is a slider only this way. The ends are a matter of the view, as a field's own `slider` is:
they are cut to what the setting takes, and the box beside the slider takes any value the setting does. They
are typed under the setting inside the composite, while it is shown there ("Slider from … to …": `HoistRange`,
the edit `setPromotedRange`, `withRange` in `promoted.ts`), stay with the control when it is renamed or joined
by another setting, and go with it.

**Which settings a composite shows is chosen inside it**, where the settings are. With the composite open,
every setting of a step has a toggle before its name (`web/src/app/workflow/field.ts`, for every setting drawn
with `Field` that says which field it is; the curves step, which draws its own, has none). Turned on, the
setting is shown on the composite step too, and its name becomes a box holding what it is called there: at
first the name it has in its step. **Settings given the same name are one setting of the composite**, set
together. Where that cannot be (a number and a text, two choices with no option in common: `mergeFields`),
each stays a setting of its own and one of them is called "name (2)": of the two, the one that comes first in
the composite keeps the name (its step's place in the layout's reading order, then the setting's place in its
step), and a later setting of that name joins whichever it can share a control with. Typing another name takes
a setting out of what it was joined with; turning the toggle off stops showing it. Each of these is the one
edit `promoteSetting`, made to the composite step in the workflow around it
(`WorkflowStore.applyToEnclosing`); what it does to the list is `promote` in `promoted.ts`. A new promoted
setting is the last on the composite.

A composite inside a composite passes its settings on the same way: what it shows of itself has the toggle
too, while the canvas is the inside of the composite around it, and is then a setting of that one as well.
Such a target is named by what the setting is called on the composite inside (`{ node, field: "Filter" }`), so
a setting that is renamed there, or no longer shown there, is no longer shown further out either
(`standingPromoted`, part of every edit made inside a composite). A value set at the outermost composite
reaches the step it is a setting of, however deep.

**A live preview comes along with its setting.** When a composite shows a setting of a step that has a live
preview (a crop, a combination of channels), using that setting on the composite opens the step's preview
beside the composite, as it opens beside the step itself, until the composite is no longer selected or that
step has been generated. It is the step's own body that the composite shows there (`HostedStep` in
`step-body.ts`): the pictures are the ones arriving at that step, a slider dragged on the composite is
followed by the preview, a drag on the preview is followed by the settings on the composite, and what is done
on the preview is done to the step: to all of its settings (the four margins of a crop), whichever of them the
composite shows. Where the composite shows one of those settings as one for several steps, the others follow
in the same edit (`insideCompositeTogether` in `edit.ts`, through `HostedStep.apply`): a crop drawn on the
picture of the first channel's crop in "Common crop" is every channel's crop. Only steps directly inside the
composite are followed so, not a parameter of a Pixel math step or a part of a filter choice. A step whose body is one control (the curves) has one toggle, for the control as a whole, and
the composite then shows that control itself, with its preview.

A new step body gets this by extending `PreviewedStep` and being registered in `step-registry.ts` like any
body: the composite finds it there (`steps/composite-step.ts` hosts every body that extends `PreviewedStep`).
What the body has to keep to is said at `PreviewedStep`: the preview is the element of class `preview`, the
styles `@include step-body`, the settings are read from `params` and changed with `setParam` or `apply`. A
body that is one control says `static whole = true` and puts `<app-hoist-row>` in its template. A body with a
real preview (`RealPreviewedStep`: "A real preview" ([editor.md](editor.md))) is hosted the same way: the
preview beside the composite is of the step inside, and runs again when its setting is changed on the
composite.

**Or the picture beside the composite is of the composite's own result.** The Image to display step has one
setting, "Follow the composite's settings live" (`live`, off unless turned on). With it on, using a setting on
the composite opens a picture of the image that step displays, worked out in the browser from the step the
setting is of onwards: that step and every one between it and the displayed image as they would be with the
slider where it is dragged (`StepStatuses.liveGiving`, `drafted` and `liveChain` in `steps/live-arriving.ts`),
drawn as one picture (`steps/composite-picture.ts`, `Sketcher.drawChain`: "Steps in a row"
([editor.md](editor.md))) on the image arriving at the first of them. So a formula and the colour taken out
after it are tuned on what the two give together, as quickly as one step's live picture follows its own
slider. It needs every one of those steps to be one that is worked out live (`sketch/stages.ts`); where one is
not, or the setting's step does not lead to the displayed image, the picture is the preview of the setting's
own step as above. A setting needs no preview of its own for this (a parameter of Pixel math has none).
`compositeDisplay` says `live`; the setting changes nothing of what is generated. Under the picture is said
what the steps drawn did to the image together, held against the image arriving at the first of them
("The health of the result" ([editor.md](editor.md))).

**Or of a step after the composite.** Above that picture is a list, "Live picture of"
(`steps/live-follow.ts`): the composite's result, and every step after it that can be drawn the same way from
the setting's step onwards, inside the composite or after it on the canvas ("A step after this one"
([editor.md](editor.md))). With one chosen the picture is of what that step gives: a palette formula in a
composite before the stretches is tuned on the image as the last stretch leaves it. The list is there only
where the result itself is drawn live, and only when there is such a step.

**A live picture can zoom in on a part at full resolution.** Under every sketch (`LiveValuesPicture`,
`live-picture.ts`) are **Zoom in** and **Whole image**. With Zoom in pressed, a rectangle dragged on the
picture, or a click (four times closer, about the point), chooses a part (`picture-crop.ts`: fractions of the
image, so it means the same part of a new image when the step before is generated again); the pictures are
then loaded again as that part of each image at its own size, and `read` and `draw` work on those exactly as
on the whole, so every sketch zooms with nothing of its own. The values come from
`GET regionValuesUrl(id, box)` (`shared/src/picture/regionstatistics.ts`): the worker reads the rectangle off
the image (its `regionsamples`, as for a region's statistics), every n-th pixel each way only where it has
more than `MOST_CROP_SAMPLES` (about 720 × 720), and the server keeps the newest 48 crops (`regions/crops/` in
the engine's directory). The server finds the image by the picture's id: each picture notes the image it is of
(`<hash>.source.json`, `previews.ts`), and the cache is searched for the hash where none is noted. The
statistics stay the whole image's, so the screen stretch and whatever a sketch reads of the whole are as
before. While a part loads the picture there is is shown enlarged to it; a part that cannot be had leaves the
picture as it was and says so. Zooming within a part goes closer still.

**Holding the picture shown large compares too.** Where a step's live picture shows the image arriving for as
long as it is held (or a real preview shows it whole: the before), its tool says so and on which input
(`registerComparison` in `step-registry.ts`, read by `comparedWith` in `step-bodies.ts`): the real previews on
their source, the stretches, Curves, Remove green noise, Saturation, Background neutralization and Pixel math on
their image, Blend images on A. Not the
combinations, whose held picture has every weight at 1 (an image no step gave), nor a composite, whose held
picture is what arrives at a step inside it. The picture of such a step shown large (`PictureModal`, opened
from the picture on the step) is then given the pictures of the image arriving there
(`StepStatuses.arrivingPicture`, once what is before has been generated as it is now): holding it shows that
image laid over the step's, at the resolution shown (the quicker picture or the one at full size) and with the
zoom and place the picture has, said beside the heading along with whether that image is linear. It is loaded
with the picture, so it is there the moment it is held, and a click still zooms as it did.

**The preview follows the canvas up and down.** A step can be far taller than the window, and the preview
stands beside it, at first level with its top. While it is open it slides down beside the step as the canvas
is scrolled, its top kept just inside the canvas's window, but never above the step's top nor with its bottom
below the step's bottom: it never covers the step, and left and right are left to the user's own scrolling
(`preview-follow.ts`, started by `PreviewedStep` for the body's `.preview`, which must be a direct child of
the body). Positions are measured on the screen and divided by the zoom, as the grid is zoomed by a transform,
which CSS `position: sticky` does not follow.

**To add a tool**: its definition in `siril.ts` or `custom.ts` (and in the list at the end of that file, which
the registry reads); for a Siril tool its commands (a builder in `sirilscript.ts`, entered in `BUILDERS`), for
one of the app's own a runner and an operation ("To add a tool's execution" ([engine.md](engine.md))); its
help (`shared/src/tool/help/`, then `node scripts/help-index.mjs`) and its card in `knowledge/tools/`
(`knowledge/README.md` says what a card is); a layout if its settings are many (`layouts.ts`); what is known
of the kind of image it takes and gives (`RULES` in `shared/src/execution/linearity.ts`: a tool that is not
there passes on what arrives and needs nothing); its extra outputs and its real preview, if it has them
(`shared/src/tool/outputs.ts`, `shared/src/tool/realpreview.ts`); and a body of its own in the editor only if
the generic one will not do (`web/src/app/workflow/step-registry.ts`). The tests hold these against each
other.
