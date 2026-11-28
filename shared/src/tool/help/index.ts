// Written by `node scripts/help-index.mjs` from the files of siril/ and app/: not to be edited by hand.
import type { AboutIndex, HelpIndex } from "./help.ts";
import * as help_asinh from "./siril/asinh.ts";
import * as help_autoghs from "./siril/autoghs.ts";
import * as help_autostretch from "./siril/autostretch.ts";
import * as help_binxy from "./siril/binxy.ts";
import * as help_ccm from "./siril/ccm.ts";
import * as help_clahe from "./siril/clahe.ts";
import * as help_crop from "./siril/crop.ts";
import * as help_denoise from "./siril/denoise.ts";
import * as help_epf from "./siril/epf.ts";
import * as help_extract_Green from "./siril/extract_Green.ts";
import * as help_extract_Ha from "./siril/extract_Ha.ts";
import * as help_extract_HaOIII from "./siril/extract_HaOIII.ts";
import * as help_find_cosme from "./siril/find_cosme.ts";
import * as help_fixbanding from "./siril/fixbanding.ts";
import * as help_fmedian from "./siril/fmedian.ts";
import * as help_gauss from "./siril/gauss.ts";
import * as help_ght from "./siril/ght.ts";
import * as help_linear_match from "./siril/linear_match.ts";
import * as help_lrgb from "./siril/lrgb.ts";
import * as help_merge_cfa from "./siril/merge_cfa.ts";
import * as help_mirror from "./siril/mirror.ts";
import * as help_mtf from "./siril/mtf.ts";
import * as help_neg from "./siril/neg.ts";
import * as help_pcc from "./siril/pcc.ts";
import * as help_platesolve from "./siril/platesolve.ts";
import * as help_pm from "./siril/pm.ts";
import * as help_resample from "./siril/resample.ts";
import * as help_rgbcomp from "./siril/rgbcomp.ts";
import * as help_rl from "./siril/rl.ts";
import * as help_rmgreen from "./siril/rmgreen.ts";
import * as help_rotate from "./siril/rotate.ts";
import * as help_satu from "./siril/satu.ts";
import * as help_spcc from "./siril/spcc.ts";
import * as help_split from "./siril/split.ts";
import * as help_split_cfa from "./siril/split_cfa.ts";
import * as help_starnet from "./siril/starnet.ts";
import * as help_subsky from "./siril/subsky.ts";
import * as help_synthstar from "./siril/synthstar.ts";
import * as help_unclipstars from "./siril/unclipstars.ts";
import * as help_unpurple from "./siril/unpurple.ts";
import * as help_unsharp from "./siril/unsharp.ts";
import * as help_wavelet from "./siril/wavelet.ts";
import * as help_tool_app_autocrop from "./app/tool_app_autocrop.ts";
import * as help_tool_app_backgroundmask from "./app/tool_app_backgroundmask.ts";
import * as help_tool_app_backgroundmodel from "./app/tool_app_backgroundmodel.ts";
import * as help_tool_app_blend from "./app/tool_app_blend.ts";
import * as help_tool_app_blurxterminator from "./app/tool_app_blurxterminator.ts";
import * as help_tool_app_calibrate from "./app/tool_app_calibrate.ts";
import * as help_tool_app_coalescefile from "./app/tool_app_coalescefile.ts";
import * as help_tool_app_coalescefileset from "./app/tool_app_coalescefileset.ts";
import * as help_tool_app_colorize from "./app/tool_app_colorize.ts";
import * as help_tool_app_composite from "./app/tool_app_composite.ts";
import * as help_tool_app_curves from "./app/tool_app_curves.ts";
import * as help_tool_app_displayimage from "./app/tool_app_displayimage.ts";
import * as help_tool_app_displaystatus from "./app/tool_app_displaystatus.ts";
import * as help_tool_app_files from "./app/tool_app_files.ts";
import * as help_tool_app_flatten from "./app/tool_app_flatten.ts";
import * as help_tool_app_input from "./app/tool_app_input.ts";
import * as help_tool_app_jpeg from "./app/tool_app_jpeg.ts";
import * as help_tool_app_level from "./app/tool_app_level.ts";
import * as help_tool_app_lightnessmask from "./app/tool_app_lightnessmask.ts";
import * as help_tool_app_linearfit from "./app/tool_app_linearfit.ts";
import * as help_tool_app_matchcalibration from "./app/tool_app_matchcalibration.ts";
import * as help_tool_app_measurepsf from "./app/tool_app_measurepsf.ts";
import * as help_tool_app_neutralize from "./app/tool_app_neutralize.ts";
import * as help_tool_app_noisexterminator from "./app/tool_app_noisexterminator.ts";
import * as help_tool_app_output from "./app/tool_app_output.ts";
import * as help_tool_app_pick from "./app/tool_app_pick.ts";
import * as help_tool_app_reducestars from "./app/tool_app_reducestars.ts";
import * as help_tool_app_register from "./app/tool_app_register.ts";
import * as help_tool_app_select from "./app/tool_app_select.ts";
import * as help_tool_app_skymatch from "./app/tool_app_skymatch.ts";
import * as help_tool_app_stack from "./app/tool_app_stack.ts";
import * as help_tool_app_starxterminator from "./app/tool_app_starxterminator.ts";
import * as help_tool_app_subframes from "./app/tool_app_subframes.ts";
import * as help_tool_app_surveygradient from "./app/tool_app_surveygradient.ts";
import * as help_tool_app_tiff from "./app/tool_app_tiff.ts";
import * as help_tool_app_writeup from "./app/tool_app_writeup.ts";

export { COMMON_HELP } from "./common/shared.ts";

/** The help of every tool that has some, by helpKey. */
export const HELP_INDEX: HelpIndex = {
  asinh: help_asinh.HELP,
  autoghs: help_autoghs.HELP,
  autostretch: help_autostretch.HELP,
  binxy: help_binxy.HELP,
  ccm: help_ccm.HELP,
  clahe: help_clahe.HELP,
  crop: help_crop.HELP,
  denoise: help_denoise.HELP,
  epf: help_epf.HELP,
  extract_Green: help_extract_Green.HELP,
  extract_Ha: help_extract_Ha.HELP,
  extract_HaOIII: help_extract_HaOIII.HELP,
  find_cosme: help_find_cosme.HELP,
  fixbanding: help_fixbanding.HELP,
  fmedian: help_fmedian.HELP,
  gauss: help_gauss.HELP,
  ght: help_ght.HELP,
  linear_match: help_linear_match.HELP,
  lrgb: help_lrgb.HELP,
  merge_cfa: help_merge_cfa.HELP,
  mirror: help_mirror.HELP,
  mtf: help_mtf.HELP,
  neg: help_neg.HELP,
  pcc: help_pcc.HELP,
  platesolve: help_platesolve.HELP,
  pm: help_pm.HELP,
  resample: help_resample.HELP,
  rgbcomp: help_rgbcomp.HELP,
  rl: help_rl.HELP,
  rmgreen: help_rmgreen.HELP,
  rotate: help_rotate.HELP,
  satu: help_satu.HELP,
  spcc: help_spcc.HELP,
  split: help_split.HELP,
  split_cfa: help_split_cfa.HELP,
  starnet: help_starnet.HELP,
  subsky: help_subsky.HELP,
  synthstar: help_synthstar.HELP,
  unclipstars: help_unclipstars.HELP,
  unpurple: help_unpurple.HELP,
  unsharp: help_unsharp.HELP,
  wavelet: help_wavelet.HELP,
  tool_app_autocrop: help_tool_app_autocrop.HELP,
  tool_app_backgroundmask: help_tool_app_backgroundmask.HELP,
  tool_app_backgroundmodel: help_tool_app_backgroundmodel.HELP,
  tool_app_blend: help_tool_app_blend.HELP,
  tool_app_blurxterminator: help_tool_app_blurxterminator.HELP,
  tool_app_calibrate: help_tool_app_calibrate.HELP,
  tool_app_coalescefile: help_tool_app_coalescefile.HELP,
  tool_app_coalescefileset: help_tool_app_coalescefileset.HELP,
  tool_app_colorize: help_tool_app_colorize.HELP,
  tool_app_composite: help_tool_app_composite.HELP,
  tool_app_curves: help_tool_app_curves.HELP,
  tool_app_displayimage: help_tool_app_displayimage.HELP,
  tool_app_displaystatus: help_tool_app_displaystatus.HELP,
  tool_app_files: help_tool_app_files.HELP,
  tool_app_flatten: help_tool_app_flatten.HELP,
  tool_app_input: help_tool_app_input.HELP,
  tool_app_jpeg: help_tool_app_jpeg.HELP,
  tool_app_level: help_tool_app_level.HELP,
  tool_app_lightnessmask: help_tool_app_lightnessmask.HELP,
  tool_app_linearfit: help_tool_app_linearfit.HELP,
  tool_app_matchcalibration: help_tool_app_matchcalibration.HELP,
  tool_app_measurepsf: help_tool_app_measurepsf.HELP,
  tool_app_neutralize: help_tool_app_neutralize.HELP,
  tool_app_noisexterminator: help_tool_app_noisexterminator.HELP,
  tool_app_output: help_tool_app_output.HELP,
  tool_app_pick: help_tool_app_pick.HELP,
  tool_app_reducestars: help_tool_app_reducestars.HELP,
  tool_app_register: help_tool_app_register.HELP,
  tool_app_select: help_tool_app_select.HELP,
  tool_app_skymatch: help_tool_app_skymatch.HELP,
  tool_app_stack: help_tool_app_stack.HELP,
  tool_app_starxterminator: help_tool_app_starxterminator.HELP,
  tool_app_subframes: help_tool_app_subframes.HELP,
  tool_app_surveygradient: help_tool_app_surveygradient.HELP,
  tool_app_tiff: help_tool_app_tiff.HELP,
  tool_app_writeup: help_tool_app_writeup.HELP,
};

/** What every tool is, by helpKey. */
export const ABOUT_INDEX: AboutIndex = {
  asinh: help_asinh.ABOUT,
  autoghs: help_autoghs.ABOUT,
  autostretch: help_autostretch.ABOUT,
  binxy: help_binxy.ABOUT,
  ccm: help_ccm.ABOUT,
  clahe: help_clahe.ABOUT,
  crop: help_crop.ABOUT,
  denoise: help_denoise.ABOUT,
  epf: help_epf.ABOUT,
  extract_Green: help_extract_Green.ABOUT,
  extract_Ha: help_extract_Ha.ABOUT,
  extract_HaOIII: help_extract_HaOIII.ABOUT,
  find_cosme: help_find_cosme.ABOUT,
  fixbanding: help_fixbanding.ABOUT,
  fmedian: help_fmedian.ABOUT,
  gauss: help_gauss.ABOUT,
  ght: help_ght.ABOUT,
  linear_match: help_linear_match.ABOUT,
  lrgb: help_lrgb.ABOUT,
  merge_cfa: help_merge_cfa.ABOUT,
  mirror: help_mirror.ABOUT,
  mtf: help_mtf.ABOUT,
  neg: help_neg.ABOUT,
  pcc: help_pcc.ABOUT,
  platesolve: help_platesolve.ABOUT,
  pm: help_pm.ABOUT,
  resample: help_resample.ABOUT,
  rgbcomp: help_rgbcomp.ABOUT,
  rl: help_rl.ABOUT,
  rmgreen: help_rmgreen.ABOUT,
  rotate: help_rotate.ABOUT,
  satu: help_satu.ABOUT,
  spcc: help_spcc.ABOUT,
  split: help_split.ABOUT,
  split_cfa: help_split_cfa.ABOUT,
  starnet: help_starnet.ABOUT,
  subsky: help_subsky.ABOUT,
  synthstar: help_synthstar.ABOUT,
  unclipstars: help_unclipstars.ABOUT,
  unpurple: help_unpurple.ABOUT,
  unsharp: help_unsharp.ABOUT,
  wavelet: help_wavelet.ABOUT,
  tool_app_autocrop: help_tool_app_autocrop.ABOUT,
  tool_app_backgroundmask: help_tool_app_backgroundmask.ABOUT,
  tool_app_backgroundmodel: help_tool_app_backgroundmodel.ABOUT,
  tool_app_blend: help_tool_app_blend.ABOUT,
  tool_app_blurxterminator: help_tool_app_blurxterminator.ABOUT,
  tool_app_calibrate: help_tool_app_calibrate.ABOUT,
  tool_app_coalescefile: help_tool_app_coalescefile.ABOUT,
  tool_app_coalescefileset: help_tool_app_coalescefileset.ABOUT,
  tool_app_colorize: help_tool_app_colorize.ABOUT,
  tool_app_composite: help_tool_app_composite.ABOUT,
  tool_app_curves: help_tool_app_curves.ABOUT,
  tool_app_displayimage: help_tool_app_displayimage.ABOUT,
  tool_app_displaystatus: help_tool_app_displaystatus.ABOUT,
  tool_app_files: help_tool_app_files.ABOUT,
  tool_app_flatten: help_tool_app_flatten.ABOUT,
  tool_app_input: help_tool_app_input.ABOUT,
  tool_app_jpeg: help_tool_app_jpeg.ABOUT,
  tool_app_level: help_tool_app_level.ABOUT,
  tool_app_lightnessmask: help_tool_app_lightnessmask.ABOUT,
  tool_app_linearfit: help_tool_app_linearfit.ABOUT,
  tool_app_matchcalibration: help_tool_app_matchcalibration.ABOUT,
  tool_app_measurepsf: help_tool_app_measurepsf.ABOUT,
  tool_app_neutralize: help_tool_app_neutralize.ABOUT,
  tool_app_noisexterminator: help_tool_app_noisexterminator.ABOUT,
  tool_app_output: help_tool_app_output.ABOUT,
  tool_app_pick: help_tool_app_pick.ABOUT,
  tool_app_reducestars: help_tool_app_reducestars.ABOUT,
  tool_app_register: help_tool_app_register.ABOUT,
  tool_app_select: help_tool_app_select.ABOUT,
  tool_app_skymatch: help_tool_app_skymatch.ABOUT,
  tool_app_stack: help_tool_app_stack.ABOUT,
  tool_app_starxterminator: help_tool_app_starxterminator.ABOUT,
  tool_app_subframes: help_tool_app_subframes.ABOUT,
  tool_app_surveygradient: help_tool_app_surveygradient.ABOUT,
  tool_app_tiff: help_tool_app_tiff.ABOUT,
  tool_app_writeup: help_tool_app_writeup.ABOUT,
};
