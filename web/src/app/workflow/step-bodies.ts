// The component that shows the inside of a step, by tool: the table step-registry.ts fills. It is kept here,
// apart from the registry, so that a step body can look another one up (a composite shows the bodies of steps
// inside it, see CompositeStep) without importing the registry, which imports every body.
import type { Type } from '@angular/core';

const COMPONENTS = new Map<string, Type<unknown>>();
let fallback: Type<unknown> | undefined;

/** Says which component shows the steps of a tool. */
export function registerStepBody(toolId: string, component: Type<unknown>): void {
  COMPONENTS.set(toolId, component);
}

/** Says which component shows the steps of every tool that has none of its own. */
export function registerDefaultStepBody(component: Type<unknown>): void {
  fallback = component;
}

/** The component that shows the inside of a step of this tool. */
export function stepBodyFor(toolId: string): Type<unknown> {
  const component = COMPONENTS.get(toolId) ?? fallback;
  if (!component) throw new Error('no step bodies are registered: step-registry.ts has not been loaded');
  return component;
}

const COMPARED = new Map<string, string>();

/**
 * Says that the live picture beside the steps of a tool shows, for as long as it is held, the image arriving
 * on this input (LivePictureBase `comparing`, the before of a real preview): the picture of the step shown
 * large (PictureModal `before`) does the same.
 */
export function registerComparison(toolId: string, input: string): void {
  COMPARED.set(toolId, input);
}

/** The input whose image holding the picture of a step of this tool shows, if holding it shows one. */
export function comparedWith(toolId: string): string | undefined {
  return COMPARED.get(toolId);
}
