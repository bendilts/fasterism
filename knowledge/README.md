# Knowledge base

Guidance for an assistant (Claude) helping someone process astrophotography with Siril through Fasterism.
It is the judgment layer: what a tool is for, when to reach for it, what to expect, what goes wrong. It is
**not** a parameter reference. Every setting of every tool, with its range and default, is in the tool
definitions compiled into the app (`shared/src/tool/siril.ts` for the steps that are Siril commands,
`shared/src/tool/custom.ts` for the app's own), and an assistant gets those live (`tool <id>`). A card names
only the few settings that decide the result. What each setting means, for the person at the editor (the panel
shown when the pointer is on a setting's label), is in `shared/src/tool/help/`, one file per tool: a good
place to look up an obscure setting. The same file says in a few lines what the tool is (`ABOUT`, the panel
shown on the tool's name in a step's title bar): the card cut down for a person, never the other way round.

| Directory        | Holds                                                                                 |
| ---------------- | ------------------------------------------------------------------------------------- |
| `tools/`         | one card per tool of the app (the file's name is below)                               |
| `workflows/`     | guides that span tools: order of operations, data types, diagnosing bad results       |
| `fixes/`         | one guide per failed quality check: what to do, step by step, when a result is wrong  |
| `fasterism/` | how the app itself works where that changes the advice (ports, sets, caching)         |
| `future-work/`   | not guidance: what the app cannot do yet and which of these files say so (its README) |

One guide is read on every draft: `workflows/first-draft-quality.md`, the checks that tell a draft that runs
from one that gets what the data holds (gradient and edges, faint nebulosity, channel balance, stars, local
contrast, sky), with how to measure each and what answers it. The skill's procedure for a first draft follows
it.

A tool is one of three kinds, and its card is named after what it is:

- a **Siril tool**, `tool_siril_<command>`: a step that is Siril commands on an image. Its card is
  `tools/<command>.md` (`tools/subsky.md` for `tool_siril_subsky`);
- a **tool of the app**, `tool_app_<name>`: everything else, from picking files to a whole stage of
  preprocessing, arithmetic of the app's own, and the programs of other makers that the app runs itself. Its
  card is `tools/<tool id>.md` (`tools/tool_app_stack.md`);
- the composite and the four steps that are its plumbing (Input, Output, Image to display, Status to display)
  have no card: `fasterism/app-steps.md` and `fasterism/standard-workflows.md` cover them.

## Rules for every file

- Written fresh, in our own words. Never copy sentences from documentation, forums or videos; list what was
  read under `sources`.
- Say only what a source supports or what is plainly true of the tool. Where sources disagree or the claim is
  folklore, say so ("commonly recommended; not documented"). No invented numbers.
- Addressed to the assistant, about the user's data: "use it when the stack still has…", not "you should".
- Compact. A full card is 350–600 words of body, a short card under 200, a workflow guide under 1200.
- Plain Markdown, no HTML, no images. Wrapped at 110 columns like the rest of the repository.
- Distributed with the app: nothing here names a file, a folder, a workflow or the equipment of the machine it
  was written on.

## Tool card template

```markdown
---
tool: tool_app_blurxterminator # the tool's id, exactly
title: BlurXTerminator # the name as the app shows it
summary: One line, at most 140 characters, that tells this tool from its neighbours. Goes in the index.
tier: full # full | short
stage: linear # preprocessing | linear | nonlinear | either | utility
distribution: third-party # siril (a Siril command) | app (the app's own) | third-party (installed separately)
vendor: RC Astro # third-party only
license: paid # third-party only: paid | free
reviewed: false # true once a person who uses the tool has checked the card
sources:
  - https://…
---

## What it does

Two to four sentences. The effect on the image, not the algorithm, unless the algorithm explains a gotcha.

## Use it when

Bullets: the situations and symptoms that call for it.

## Don't use it when

Bullets: where it is the wrong tool or does damage, and what to use instead.

## Where it goes

Linear or non-linear, what must already have been done, what should come after.

## Settings that matter

Three to six bullets, each starting with the setting's id in backticks exactly as in the tool definition
(`sharpen_stars`), then its label, what it changes, and a sensible starting point with the reason. Leave
out everything that is fine at its default.

## What to expect

What a good result looks like, how long it takes, how to tell it worked.

## Gotchas

Bullets: the mistakes people actually make, version differences, requirements (a plate solution, a GPU,
a catalogue, linear data).

## Alternatives

Other tools for the same job and when each is the better choice.

## In Fasterism

What is particular to a node graph run with nobody at a dialog: which ports to connect, what Siril is really
given (a setting translated, a combination Siril refuses), anything interactive that is unavailable, what the
standard workflows do with the tool.

## Getting it

Third-party tools only. Who makes it, what it costs (as a statement of fact with the date checked, since
prices change) and whether there is a trial, where to get it, how it is installed and licensed, what else it
needs (a graphics processor, model files), and how the app finds it (Settings › Siril, "Check", says whether
it did).
```

`distribution` says whose the work is. `siril`: a command of the Siril the app runs, there whenever the app
works at all. `app`: the app's own arithmetic or its own use of Siril's sequence commands. `third-party`: a
program of another maker that must be installed beside them, which the app does without until it is: StarNet
(free) behind `tool_siril_starnet`, and RC Astro's command line tool (paid) behind the three XTerminator
tools. A tool of the app that only needs such a program for part of its work (Separate stars, which runs
StarNet) is `app`, and its card says what it needs.

`tier: short` cards keep _What it does_, _Use it when_, _Gotchas_ and _In Fasterism_. A test checks every
card against the tool it names: the file's name, the sections of its tier, the setting ids its "Settings that
matter" bullets start with, and that every tool has a card (`server/src/knowledge.ts`,
`server/test/knowledge.test.ts`).

## Workflow guide front matter

```markdown
---
guide: processing-order # the file name without .md
title: The order of operations
summary: One line for the index.
reviewed: false
sources:
  - https://…
---
```

A guide refers to a tool by the name the app shows, with its id in backticks where it is first named:
Background extraction (`tool_siril_subsky`). The id is what `add` takes and how a reader finds the card. A
standard workflow is named the same way (`standard_channel`), and another guide by its file name in backticks
(`processing-order`). The same test checks that every such id, here and in the assistant's skill, is a tool or
a standard workflow there is.

## Fix guides

The assistant's skill (`.claude/skills/fasterism-workflows/SKILL.md`) has a check for each phase of a
workflow, from the frames to the final image, and for each check the file of `fixes/` to read when it fails. A
fix guide has a workflow guide's front matter and is a procedure, not a survey: it opens with the failed check
it answers ("Read this when…"), then says what to look at, what to change and in which order, in the app's own
terms (its steps, blocks and the assistant's commands), and what was seen when it was done before. It is read
only when its check fails, so it may be as specific as it needs to be; what is true of a tool whatever the
situation stays on the tool's card, which the fix names. A new way a result goes wrong gets a new file here
and a line in the skill's table, in the same piece of work.
