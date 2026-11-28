---
tool: tool_app_surveygradient
title: Survey gradient
summary: Takes the gradient out of a plate-solved linear image against a sky survey of its field, even under nebulosity filling the frame.
tier: full
stage: linear
distribution: app
reviewed: false
sources:
  - server/worker/ops_survey.py
  - shared/src/tool/custom.ts
  - https://alasky.cds.unistra.fr/hips-image-services/hips2fits
  - http://www.simg.de/nebulae3/dr0_2/
---

## What it does

Fetches an image of the same field from a sky survey, in the image's own projection (from its plate
solution), and fits the image as what the survey shows, answered by the image's own response to it (a curve of
degree 2: the plates are not quite linear), plus a smooth surface: a grid of cubic splines with a knot every
`scale` pixels. Both are fitted together over the whole frame, the subject included, on the image binned to
about 800 pixels across with the stars taken out of image and survey, robustly (what the survey does not show,
a star, a satellite, a fault of the plate, carries little weight). The surface is the gradient: it is
subtracted at full size, its median added back so the sky keeps its level. The image's flux scale never has to
match the survey's; the fit finds it. A colour image is fitted channel by channel, each against the same survey.

An image of the same field on `in_reference` (registered to this one, of its size) stands for the survey:
nothing is fetched, and no plate solution is needed. For OIII, which no survey shows, it is the Hα of the same
frames with its own gradient taken out: the OIII's response to the Hα is fitted with the surface, so the OIII
glow where Hα glows is kept and what is smooth and not in Hα goes with the gradient.

An image without a plate solution, whose header says where it points (RA and DEC) and its pixel scale
(FOCALLEN, XPIXSZ), is solved against the red plates first, star for star, and the solution goes on in the
result's header; the status line says so.

The survey shows the nebulosity but had no gradient across the few degrees of a plate, so the fit can tell
the two apart everywhere, where a model fitted to samples of the sky (Background model) only sees the gradient
between the subjects and guesses under them.

## Use it when

- Nebulosity fills most of the frame (a large emission region, a field in the Milky Way) and a sky mask finds
  little true sky: Background model then either guesses the gradient under the nebula or takes the faint outer
  nebulosity for sky, which leaves bright edges, a bright or dark middle and coloured bands after the stretch.
- The flats left something larger than stars but smaller than the frame (a dark patch, a bright arc along an
  edge, a corner): a smaller `scale` follows it, and the survey keeps the subject out of the surface.
- Hα (and red, luminance, colour) of a field the plates show; SII too where its master has faults finer than a
  sky-sample model can follow. OIII against NSNS OIII where the field is north of −16°, otherwise against the
  Hα on `in_reference` (below).

## Don't use it when

- The image has no plate solution and its header does not say where it points and its pixel scale (then put
  a Plate solve step before it).
- The field is wider than about two degrees: the plates' own vignetting shows at that scale.
- The subject is too faint for the survey to show (a faint galaxy's halo, faint OIII the blue plates do not
  catch) and the sky around it is plain: there Background model with a sky mask is as good, and needs no
  network.
- The image is stretched.

## Where it goes

Linear, after the crop (the empty borders of registration are left out of the fit, but cropping first keeps
them out of everything after) and after the plate solve, before colour calibration, deconvolution and the
stretch. In place of Background model, not after it.

## Settings that matter

- `survey` (Survey): `filter`, by the filter (`filterWavelength`, `filterBandwidth`, `filterNarrowband`, which
  a survey Linear block's Filter choice writes): a narrowband filter's own NSNS line, a broadband one's DSS2
  plates (red above 580 nm, blue below 520, both between or for a luminance), NSNS Hα with no filter given; the
  blocks' default. `dss2red`, the Digitized Sky Survey's red plates, for Hα, SII, red and luminance;
  `dss2blue`, the blue plates, for blue; `dss2`, both, which the fit weighs for itself (colour images,
  luminance); `iphas`, IPHAS's Hα, sharper but within about 5° of the northern Milky Way only; `nsns_halpha`,
  `nsns_oiii`, `nsns_sii`, the Northern Sky Narrowband Survey's lines with the starlight taken out, north of
  −16°, at about 10″: the one matching the master's filter. Its Hα is levelled at large scales against an
  all-sky Hα survey; its OIII and SII were levelled within each of its own fields and lack what is broader than
  about 3°.
- `scale` (Gradient scale, px): 512 (768 in the survey Linear blocks, whose `survey` is `filter`). The smallest feature the gradient may have. 256 follows an arc or a band
  along an edge (a reflection, a faint SII master's flat); 1024 or more for a field the survey shows little of.
  It can be smaller than a sky-sample model could take, as the survey keeps the subject out.
- `flatten` (Flatten the subject's large scales by, %): 0. Above 0, that share of the subject's large-scale
  light as the survey shows it is taken out with the gradient, lowering a big glow against its faint outskirts
  so the stretch shows the outskirts and the structure inside the glow. Against a reference correction scaled
  by photometry, three Hα fields wanted 20, 10 and 0 (the survey Linear blocks start at 10): 20 where a bright
  core dominated haze and dark outskirts; 0 where 20 left the frame's perimeter brighter than the reference's;
  10 where 20 put the dark lanes inside the bright glow below the sky (purple lanes after the palette). An OIII
  master against Hα on Reference wanted 20–40: start there at 30 (on one field the core's blue against red
  came out 1.18 at 10, 1.06 at 30, 1.02 at 40, for a reference's 1.02). Keep it under 50, and measure the darkest lane against the sky.
- `download` (Download the survey, from CDS, once): on. The first time a field is met a cutout is fetched;
  after that it is kept. Off, a field not met before fails the step, saying so.

## What to expect

A sky as even as the survey's, the subject's large-scale shape kept as the survey shows it, without the
bright perimeter, dark middle or coloured bands a sky-sample model leaves where nebulosity fills the frame.
The status line says which survey, the scale, how large the gradient taken out was (from least to most) and
how much of the field the fit kept; nearly all of it should be kept. Connect `out_model` to see what was taken
out: it should be smooth and show nothing of the subject.

## Gotchas

- It needs the network the first time a field is met (sky coordinates and size only are sent to CDS); the
  cutout is kept in the app's directory (`surveys/`), which can be deleted at any time.
- A field outside the survey (IPHAS away from the Milky Way, NSNS south of −16°) is refused, saying how much
  of it is covered.
- Measured on one field filled by nebulosity: against NSNS Hα the Hα master kept 1.2 times
  the subject above the sky that DSS2 red left it, with the same even edges; NSNS OIII kept 1.2 times what the
  Hα on `in_reference` left the OIII, the gain where OIII is not in Hα, the sky as even. A faint SII master
  (its subject a fraction of the noise) did worse against NSNS SII: 0.6 of what Background model on a sky mask
  kept at 512 px, 0.8 at 1024, with a dark patch where the survey showed less than the image; on two more
  fields faint OIII and SII kept 15–27 % less. A sky-mask model keeps more there but can keep residual gradient
  as nebula; NSNS keeps what the survey shows is there. Give faint SII 1024 px; the Hα on `in_reference` or a
  sky mask is the other way, for who wants every bit of a faint channel.
- NSNS's OIII and SII have no structure broader than about 3° (each of its fields was levelled on its own
  darkest parts): on a field wider than that, a glow that broad is taken for gradient. Below that, a glow the
  survey shows is kept even where it is not in Hα, which the Hα on `in_reference` cannot do.
- IPHAS is a mosaic of separate camera fields whose levels do not quite agree: where a field's edge crosses the
  image, its rectangle (a brighter block, a straight-edged glow) is kept as if it were sky structure. Look at
  `out_model` or the result for straight edges; DSS2 red, smooth across the field, is the safer choice for Hα,
  and was right where IPHAS left a bright rectangle at the top and a brighter band down one side.
- Structure of the image that the survey does not show and that is larger than `scale` is taken for gradient,
  and structure the survey shows more strongly than the image has it is kept too strongly. That rules out OIII:
  no survey shows it (the blue plates are Hβ and starlight as much as OIII), and against them an OIII master
  came out with twice the large-scale contrast of a reference-survey correction in one field and lost its OIII
  cloud in another. Correct OIII against the gradient-corrected Hα of the same frames on `in_reference` (on one
  field its OIII then kept 0.85 of a reference-survey correction's share against Hα after the linear fit, where
  Background model on samples of the whole master kept 0.41 and took the OIII of half the frame), or with
  Background model and a sky mask.
- Against an Hα reference, OIII that is not where Hα is and is broader than `scale` still goes with the gradient;
  20 % `flatten` and a `scale` of 768 kept a broad glow off the Hα filaments on that field, 512 or 0 % left one.
- `flatten` lowers everything that sits inside the subject's large-scale glow, the dark lanes across it too:
  above 0 a dust lane can end below the sky in that channel and turn the complementary colour after the
  stretch (purple lanes in an SHO image whose Hα was flattened by 20 %: the darkest tenth of a lane −0.07 of
  the core's brightness for −0.01). Measure the lanes, not only the outskirts, when choosing it.
- A channel corrected by another method can keep another gradient, which shows as a coloured band after the
  stretch: compare the channels' sky maps (`measure`) before combining them.
- The surveys ask to be credited: the Digitized Sky Surveys (Space Telescope Science Institute, from the
  photographic plates of the Palomar and UK Schmidt telescopes), IPHAS, the Northern Sky Narrowband Survey
  (Stefan Ziegenbalg; its Hα calibrated with WHAM, the Wisconsin H-Alpha Mapper), and CDS's hips2fits.
- Licences: NSNS is CC BY-NC-SA 4.0, free for non-commercial use (its licensing page offers other terms), and
  the DSS2 plates are likewise for non-commercial use. A user who sells prints should know which survey a
  master was corrected against.

## Alternatives

Background model (`tool_app_backgroundmodel`), fitted to samples of the sky kept off the subject by a sky
mask: no network, and as good where the sky between the subjects is plain; the Starless gradient removal block
(`standard_starless_gradient`); Background extraction (`tool_siril_subsky`), Siril's own.

## In Fasterism

Ports: `in_image` (one image or a set; plate-solved, or with its pointing and pixel scale in its header),
`in_reference` (optional: an image of the same field in place of the survey; its first channel serves every
channel), `out_image`, and `out_model` (made only while a line
leaves it). No live preview. The app's own arithmetic, with a cutout from CDS's hips2fits service, kept once
fetched. Known-stretched input draws a warning. The survey Linear blocks (`standard_linear_channel_survey`,
`standard_linear_channel_survey_siril`) have it in place of Background model, with Reference as an input of
the block. A failure for want of the network, of a plate solution or of the survey's coverage says why and
names the Background model as the other way; nothing is swapped by itself.
