<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/brand/logo-dark.svg" />
    <img src="docs/brand/logo.svg" alt="Fasterism" width="330" />
  </picture>
</p>

# Fasterism

Build your astrophotography processing as a workflow you can see, change and run again, instead of a string of
commands and dialogs you have to remember.

Fasterism is a node-graph editor that runs in your browser. Each step is a tool (a Siril command with its
settings, or one of Fasterism's own steps), and lines carry images from one step to the next: calibration,
registration, stacking, background extraction, colour calibration, stretching and finishing, laid out on a
canvas. Fasterism runs your own Siril in the background to carry the workflow out, keeps what every step
gave, and runs a step again only when something feeding it has changed.

## Who it is for

Astrophotographers who process their images with [Siril](https://siril.org/) (or would like to) and want to:

- see a whole processing chain at once, and change one step without redoing the rest by hand;
- run the same chain on the next night's data, or on another target, with the frames swapped;
- try a setting and see the result on the step itself, often live as you drag;
- keep a record of exactly how an image was made, and a write-up of it for sharing.

Fasterism does not replace Siril: it drives it. Siril is free, and you install it yourself.

## What you get

- **A canvas of steps** with automatic layout: insert, group into composite blocks, undo, copy and paste.
- **Ready-made standard workflows** for the stages nearly every image goes through: one filter's frames to a
  master, cropping the masters to what they share, gradient removal, a master made ready for stretching, an
  automatic stretch.
- **Editors made for the steps that need them**: curves, histogram, generalised hyperbolic and arcsinh
  stretches, crop, channel combination, pixel math and more, with live previews on the step.
- **A cache of everything**: generating again only redoes what changed. Every workflow keeps a full history.
- **Open in Siril**: show the image of any step's enlarged picture in Siril itself, to look at it closely or
  try something by hand.
- **Claude as an assistant (optional)**: with [Claude Code](https://claude.com/claude-code), ask in plain
  words for a workflow to be built or changed, in a panel beside your work. Every change it makes is in the
  workflow's history and can be undone.

## Status

Fasterism is young (version 0.0.1). It is developed and tested on macOS with Siril 1.4.4. Windows and
Linux are supported by the code and checked by automated tests, but have not yet been used for real image
processing. Reports of what works and what does not are very welcome.

## Requirements

- **[Siril](https://siril.org/download/) 1.4 or newer**, installed on the same computer.
- **[Node.js](https://nodejs.org/) 22.18 or newer.** Fasterism runs on it; its installer is all you need.
- **[Python](https://www.python.org/) 3.10 or newer** on the computer (most systems have one). Fasterism
  does not use it as it is: the first time it needs it, it makes a Python environment of its own from it and
  installs numpy, scipy, astropy, pillow, sep and opencv-python-headless there. That takes a minute or two and
  needs the internet, once. Your Python's own packages are not touched, and neither is the Python that Siril
  brings.
- **[Git](https://git-scm.com/)**, to download Fasterism and update it.
- **A current browser.** It is developed in Chrome. Live previews are fastest where the browser has WebGPU
  (current Chrome, Edge and Safari); without it they are worked out more slowly, but still work.
- **Disk space** for the cache Fasterism keeps of what it makes: up to 100 GB by default, adjustable. Its
  images are stored compressed unless you choose otherwise (Settings › Cache › Image files: Compact keeps a
  26-megapixel frame in 20 to 30 MB instead of 104, its values within a small part of the image's own noise,
  compressing in the background while nothing is being generated, so generating is no slower for it;
  Original keeps them uncompressed, bit for bit).

Strongly recommended:

- **[StarNet](https://www.starnetastro.com/cli-tools/starnet/)'s command line program** (free). It separates
  the stars from the rest of an image, and Siril has no way of its own to do that. Fasterism counts on it in
  many places: the workflows that "Start from your frames" builds, the standard workflows and the help all
  assume you can take the stars out and put them back (star removal, Separate stars, Reduce star size).
  Without it, those steps stop and say why. Siril runs it, so Siril has to know where it is: set it in
  Siril's preferences, or have `starnet2` on your PATH.

Optional:

- **[RC Astro](https://www.rc-astro.com/)'s command line tool** with its licences (paid), for the
  BlurXTerminator, NoiseXTerminator and StarXTerminator steps. Two of the standard workflows use the first
  two.
- **[Claude Code](https://claude.com/claude-code)** and a Claude account, for the assistant.

The setup wizard tells you which of these you have.

## Installation

In a terminal (Terminal on macOS, PowerShell on Windows):

```
git clone https://github.com/bendilts/fasterism.git
cd fasterism
npm install
npm run build
npm start
```

Fasterism opens in your browser by itself (at **http://localhost:7400**, should it not). Leave the
terminal open while you use Fasterism; press Ctrl+C in it to stop. Next time, `npm start` in the
`fasterism` folder is all it takes. (`npm run serve` starts it without the build step, and rebuilds it
whenever its source changes: the way to run it while working on Fasterism itself.)

### First run

A new installation opens on a short setup wizard, and nothing else is available until it is done:

1. **Siril**: Fasterism finds Siril where its installer puts it (or you point it to where it is), runs it
   on a short script to check that it works, and makes its own Python environment. It then says whether
   StarNet (strongly recommended) and RC Astro's tools are there; both can be added later.
2. **Home folder**: the folder that holds your frames, or one above it. Fasterism keeps your workflows in
   a `Workflows` folder there, and its cache in a hidden `.fasterism` folder.
3. **Filters**: the filters you image through, as your frames name them. Fasterism reads the names from
   your frames and suggests what kind each is; you confirm, or say you do not use filters yet.
4. **Claude**: turn the assistant on (it checks that Claude Code is installed and signed in) or decline.

Everything can be changed later in Settings (the ☰ menu). For colour from red, green and blue filters, add
there (Settings › Filters) what Siril's database calls your camera's sensor and each of those filters, before
you add a "Linear colour" block: it calibrates colour on the spectra of the stars, through those curves. Siril's console
prints the names it knows (`spcc_list monosensor`, `spcc_list redfilter`, and so on).

### A first workflow

The start page is your library of workflows. **New workflow** makes an empty one and opens it on the canvas.

- **From your frames**: an empty workflow offers **Start from your frames**. Choose the folder of a night's
  lights (the newest are listed first). Fasterism reads their headers and finds the flats in your home folder
  and the darks in its `calibration` folder that match them. It also warns you about lights of two targets in
  one folder, or subs taken while the mount was not tracking. Say whether nebulosity fills the frame, how dark
  your sky was and, for narrowband, the palette (SHO, HOO…). It builds the whole workflow, from the lights to a
  JPEG, with every setting at a sensible starting point. **Generate** it to see a first image, then adjust it
  from there. It is for a mono camera with filters: narrowband, R, G and B with or without L and Hα, or one
  filter alone.
- **By hand**: point at an empty cell of the canvas and click its **+**. The search box that opens lists the
  standard workflows and every tool. A good start is a **Files** step pointed at a night's folder, connected
  to the Lights and the Flats of a "Channel: calibrate, register, stack" block (it picks one filter's frames,
  and looks for the matching darks in the `calibration/darks` folder of your home folder unless you name
  another on the block), then "Auto stretch" and a **JPEG** step at the end. Drag from a port's dot to connect
  two steps. Select a step and press **Generate** to run everything up to it; its picture appears on the step
  when it is done.
- **By asking**: open the Claude panel (the first button of the editor's toolbar, or Show Claude in the ☰
  menu) and say what you have and what you want, in your own words:
  "build a workflow for the SHO frames in the folder from last night". Claude looks at your frames, puts the
  workflow together on the canvas while you watch, generates it and checks the results with you.

A step that is Siril commands shows the settings of those commands; pointing at a setting's name explains it.

### Checking the result

Once a workflow has been generated, **Checks** (the toolbar button beside the histories) measures what it gave
against what a good image needs, phase by phase: each master's background (a gradient left in), noise stars (specks
of a faint channel that sharpening made star-sized, which the other channels lack), a tinted sky before the
stretch, the stretch (nothing blown or crushed, the sky dark but not black, the subject well up) and the final
image. Each number is drawn as a bar from red through yellow to green, with a pointer at the value (point at the bar
for the ranges, or open "What this checks" under a heading). Each finding has a **Show** button for the step. Where
the app can fix it, a button does so as one change you can undo:
- **Find stretch settings** works out a first guess at the stretch from the image itself: how bright the sky ends
  up, how hard the stretch is, and a contrast pass. The stretch stays automatic. Where the contrast pass is left
  doing nothing, **Guess both stretches** sets the two together, so the first one leaves the brightest parts room
  for the contrast pass to work in.
- **Put Remove noise stars before the combination** adds the standard block that takes noise stars out.
- **Put Background neutralization before the stretch** evens a tinted sky.

Generate again to see the result.

### Updating

In the `fasterism` folder, with Fasterism stopped:

```
git pull
npm install
npm run build
npm start
```

Your settings, workflows and cache are kept. After installing or updating Siril, StarNet or RC Astro's tool,
open Settings › Siril and choose **Check**, to see that everything is still found.

## Where your things are

| What | Where |
| --- | --- |
| Workflows | the `Workflows` folder in your home folder, as plain files you can back up |
| Saved composites | the `Composites` folder beside it |
| The cache of what steps gave | the hidden `.fasterism` folder in your home folder: safe to clear (Settings › Cache), it is made again as needed |
| Settings, Fasterism's Python environment and the configuration it runs Siril with | `~/.config/fasterism/` on macOS and Linux, `%APPDATA%\fasterism\` on Windows |

Your own Siril is left as it is. Fasterism runs it with a configuration file of its own, which starts as a
copy of yours. Where StarNet and your star catalogues are it takes over from yours later too, if its own copy
does not say. For anything else you change in Siril's preferences and want Fasterism to have (or to change
where StarNet is), delete `siril.ini` in the settings folder: it is copied afresh the next time it is needed.

Nothing is sent anywhere: Fasterism has no account and no telemetry, and answers only to your own
computer. (Some steps go to the internet for what they need, as they do in Siril: plate solving and colour
calibration fetch star catalogues. If you turn on Claude, what you ask it goes to Anthropic, as with any use
of Claude Code.)

## Options

`npm start -- --port 7401` uses another port, should 7400 be taken. `--settings <file>` keeps the settings in
another file. `--no-open` starts it without opening the browser. The Siril to run is chosen in Settings ›
Siril; the `SIRIL_BIN` environment variable names it when the settings do not. `FASTERISM_PYTHON` names
the Python to make the environment from, and `RC_ASTRO_BIN` RC Astro's tool, where they are not found by
themselves.

## Troubleshooting

- **"port 7400 is in use"**: Fasterism is already running in another terminal, or something else uses the
  port. Use `npm start -- --port 7401`, which opens http://localhost:7401.
- **The page says "backend not answering"**: the terminal running `npm start` was closed or stopped. Start it
  again.
- **Siril is not found**: in the wizard or Settings › Siril, choose Browse and pick the folder Siril is
  installed in (on a Mac, Applications › Siril).
- **The check says there is no Python**: install Python 3.10 or newer (python.org, or your system's package
  manager) and check again; or name one in the `FASTERISM_PYTHON` environment variable before starting.
- **The Python environment cannot be made**: it needs the internet for its packages, once. Check the
  connection and check again.
- **A star removal step fails for want of StarNet**: install StarNet's command line program, put `starnet2` on
  your PATH or name it in Siril's preferences, and check again in Settings › Siril.
- **A BlurXTerminator, NoiseXTerminator or StarXTerminator step fails**: the step's message says whether RC
  Astro's tool is missing or not licensed on this computer, and what to do.
- **The Claude panel does not start**: Settings › Claude › Check says what is missing and what to do.

## Uninstalling

Delete the `fasterism` folder, and the settings folder from the table above. Your workflows stay in your
home folder until you delete them; the `.fasterism` cache folder there can go too.

## Developing

How Fasterism is built, its design and its conventions are in [docs/](docs/README.md). The `knowledge/`
folder holds the guidance the assistant uses about processing with Siril.

## License

[MIT](LICENSE). Fasterism is an independent project, not affiliated with or endorsed by the makers of
Siril, StarNet or RC Astro's tools. Siril, Claude and the third-party tools named here belong to their owners.
