// Which component shows the inside of a step, by tool. To give a tool its own UI, write a component that
// extends StepBody and add a line here; every tool without one gets GenericStep, which builds its controls
// from the tool's field definitions.
//
// A body that extends PreviewedStep (a live preview beside the step) needs nothing more to be shown on a
// composite that shows one of its step's settings: see PreviewedStep.
import type { Type } from '@angular/core';
import {
  AUTO_CROP,
  BLEND,
  BLURX,
  CALIBRATE,
  COMPOSITE,
  CURVES,
  INPUT,
  JPEG,
  COLORIZE,
  FLATTEN,
  NEUTRALIZE,
  OUTPUT,
  PICK,
  REGISTER,
  SELECT_SUBFRAMES,
  SKY_MATCHING,
  STACK,
  TIFF,
  WRITE_UP,
} from '@fasterism/shared/tool/custom';
import { REAL_PREVIEWS } from '@fasterism/shared/tool/realpreview';
import type { ToolId } from '@fasterism/shared/tool/registry';
import { ASINH, CROP, GHT, LRGB, MTF, PM, RESAMPLE, RGBCOMP, RMGREEN, ROTATE, SATU } from '@fasterism/shared/tool/siril';
import type { StepBody, StepFor } from './step-body';
import { registerComparison, registerDefaultStepBody, registerStepBody } from './step-bodies';
import { ArcsinhStep } from './steps/arcsinh/arcsinh-step';
import { GhsStep } from './steps/ghs/ghs-step';
import { AutoCropStep } from './steps/autocrop/autocrop-step';
import { BlendStep } from './steps/blend/blend-step';
import { BlurXTerminatorStep } from './steps/blurx/blurxterminator-step';
import { BoundaryStep } from './steps/boundary-step';
import { CombinationStep } from './steps/combination/combination-step';
import { CompositeStep } from './steps/composite-step';
import { CropStep } from './steps/crop/crop-step';
import { CurvesStep } from './steps/curves/curves-step';
import { HistogramStep } from './steps/histogram/histogram-step';
import { JpegStep } from './steps/jpeg-step';
import { NeutralizeStep } from './steps/neutralize/neutralize-step';
import { TiffStep } from './steps/tiff-step';
import { PickStep } from './steps/pick-step';
import { PixelMathStep } from './steps/pixelmath/pixelmath-step';
import { PreprocessingStep } from './steps/preprocessing/preprocessing-step';
import { GenericStep } from './steps/generic-step';
import { RealPreviewStep } from './steps/real-preview/real-preview-step';
import { ResampleStep } from './steps/resample/resample-step';
import { RotationStep } from './steps/rotation-step';
import { SubframesStep } from './steps/subframes/subframes-step';
import { RemoveGreenStep } from './steps/rmgreen/rmgreen-step';
import { SaturationStep } from './steps/saturation/saturation-step';
import { ColorizeStep } from './steps/colorize/colorize-step';
import { FlattenStep } from './steps/flatten/flatten-step';
import { WriteupStep } from './steps/writeup-step';

// Stored untyped: a component's `step` input accepts exactly its own tool's step, and own() below has
// checked that pairing by the time an entry is in the map.
type Entry = readonly [toolId: string, component: Type<unknown>];

/** One or more tools and the component for them, which must be written for exactly those tools' steps. */
function own<Id extends ToolId>(component: Type<StepBody<StepFor<Id>>>, ...tools: { readonly id: Id }[]): Entry[] {
  return tools.map((tool) => [tool.id, component]);
}

/** One or more tools and a component that takes the step of any tool, as GenericStep does: it reads the settings by name. */
function any(component: Type<StepBody>, ...tools: { readonly id: ToolId }[]): Entry[] {
  return tools.map((tool) => [tool.id, component]);
}

/**
 * Every tool that has a real preview (`shared/src/tool/realpreview.ts`: the step's own operation run on a part
 * of the image) gets the generic settings with that preview beside them. One with a body of its own is entered
 * below as any other, and that body is then the one that has the preview (it extends RealPreviewedStep).
 */
function realPreviews(): Entry[] {
  return Object.keys(REAL_PREVIEWS).map((toolId) => [toolId, RealPreviewStep]);
}

for (const [toolId, component] of [
  // (first: a later entry for the same tool takes its place)
  ...realPreviews(),
  ...own(JpegStep, JPEG),
  ...own(TiffStep, TIFF),
  ...own(PickStep, PICK),
  ...own(WriteupStep, WRITE_UP),
  ...own(SubframesStep, SELECT_SUBFRAMES),
  ...own(BoundaryStep, INPUT, OUTPUT),
  ...own(CompositeStep, COMPOSITE),
  ...own(HistogramStep, MTF),
  ...own(AutoCropStep, AUTO_CROP),
  ...own(BlendStep, BLEND),
  ...any(GhsStep, GHT),
  ...any(ArcsinhStep, ASINH),
  ...any(CurvesStep, CURVES),
  ...any(RemoveGreenStep, RMGREEN),
  ...any(SaturationStep, SATU),
  ...any(NeutralizeStep, NEUTRALIZE),
  ...any(ColorizeStep, COLORIZE),
  ...any(FlattenStep, FLATTEN),
  ...any(CombinationStep, RGBCOMP, LRGB),
  ...any(PixelMathStep, PM),
  ...any(CropStep, CROP),
  ...any(RotationStep, ROTATE),
  ...any(ResampleStep, RESAMPLE),
  ...any(PreprocessingStep, CALIBRATE, REGISTER, SKY_MATCHING, STACK),
  ...any(BlurXTerminatorStep, BLURX),
] as const) {
  registerStepBody(toolId, component);
}
registerDefaultStepBody(GenericStep);

// The steps whose live picture shows the image arriving for as long as it is held, and on which input: the
// picture of such a step shown large does the same (registerComparison). Not a combination's, which held shows
// with every weight at 1, an image no step gave; nor a composite's, which shows what arrives at a step inside it.
for (const [toolId, input] of [
  ...Object.entries(REAL_PREVIEWS).map(([toolId, spec]) => [toolId, spec.source ?? 'in_image'] as const),
  ...[MTF, CURVES, ASINH, GHT, RMGREEN, SATU, PM, NEUTRALIZE, COLORIZE, FLATTEN].map((tool) => [tool.id, 'in_image'] as const),
  [BLEND.id, 'in_a'] as const,
]) {
  registerComparison(toolId, input);
}

export { stepBodyFor } from './step-bodies';
