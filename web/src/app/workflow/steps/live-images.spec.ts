import { TestBed } from '@angular/core/testing';
import { fingerprints } from '@fasterism/shared/execution/fingerprint';
import { flatten } from '@fasterism/shared/execution/plan';
import { previewUrl } from '@fasterism/shared/generation';
import { statisticsOf, stretched } from '@fasterism/shared/picture/stretch';
import type { PictureStatistics, PictureValues } from '@fasterism/shared/picture/values';
import { addStep as addStepOfSpan, connect, removeItems, setParam, type NewStep } from '@fasterism/shared/workflow/edit';
import { newStep } from '@fasterism/shared/workflow/graph';
import type { NodeId } from '@fasterism/shared/workflow/ids';
import { Generations } from '../../execution/generations';
import { StepStatuses } from '../../execution/step-statuses';
import { WorkflowStore } from '../workflow-store';
import { isLiveAddress, liveAddressOf, liveImageAt, type LiveImage } from './live-arriving';
import { generatedEvent } from './sketch-testing';
import { countedChannel, LiveImages, partOf, screenStretchOf, type Arrived, type WorkedOut } from './live-images';
import { neutralDrawing, renderNeutralize } from './neutralize/neutralize';
import { HEIGHT as RUN_HEIGHT, RUNS, testImage, WIDTH as RUN_WIDTH } from './neutralize/neutralize-runs';
import { sirilStatistic } from '@fasterism/shared/tool/sirilpm-statistics';

const addStep = (step: NewStep, at: { column: number; row: number }) => addStepOfSpan(step, at, 1);

/** Noise-like samples, the same every time: a dark sky, as a linear image has. */
function sky(length: number, seed: number): Float32Array {
  let state = seed;
  return Float32Array.from({ length }, () => 0.002 + ((state = (state * 16807) % 2147483647) / 2147483647) ** 4 * 0.2);
}

describe('the image arriving, worked out live through steps that are not generated', () => {
  describe('which image it is', () => {
    let store: WorkflowStore;
    let statuses: StepStatuses;
    let generations: Generations;
    const PICTURE = 'ab'.repeat(32);

    const settle = () => TestBed.tick();
    /** The server tells of a step generated as it is now, giving an image. */
    const generated = (node: NodeId) => {
      const fingerprint = fingerprints(flatten(store.document())).get(node) ?? '';
      generations.receive(JSON.stringify(generatedEvent([{ node, fingerprint, image: PICTURE }])));
    };
    const arriving = (id: NodeId) => statuses.arrivingLive([id], 'in_image');

    beforeEach(() => {
      store = TestBed.inject(WorkflowStore);
      generations = TestBed.inject(Generations);
      statuses = TestBed.inject(StepStatuses);
      // four Histogram transformation steps in a row
      for (let column = 0; column < 4; column++) store.apply(addStep(newStep('tool_siril_mtf'), { column, row: 0 }));
      for (const [from, to] of [
        ['node_1', 'node_2'],
        ['node_2', 'node_3'],
        ['node_3', 'node_4'],
      ] as const)
        store.apply(connect({ node: from, port: 'out_image' }, { node: to, port: 'in_image' }));
    });

    it('is the picture of the step before where that is generated', () => {
      generated('node_1');
      settle();
      expect(arriving('node_2')).toBe(previewUrl(PICTURE));
      expect(statuses.arriving(['node_2'], 'in_image')).toBe(previewUrl(PICTURE));
    });

    it('is worked out from the last picture there is, through every step after it', () => {
      generated('node_1');
      settle();
      // (the picture itself is only of a generated step)
      expect(statuses.arriving(['node_4'], 'in_image')).toBeUndefined();
      const address = arriving('node_4') ?? '';
      expect(isLiveAddress(address)).toBe(true);
      const image = liveImageAt(address);
      expect(image).toMatchObject({ tool: 'tool_siril_mtf', steps: 2, mask: undefined });
      // the step before that, worked out from the picture
      expect(liveImageAt(image?.image ?? '')).toMatchObject({ tool: 'tool_siril_mtf', steps: 1, image: previewUrl(PICTURE) });
      // the same image has the same address
      expect(arriving('node_4')).toBe(address);
    });

    it('is another image once a step on the way is changed', () => {
      generated('node_1');
      settle();
      const before = arriving('node_4');
      store.apply(setParam('node_2', 'mid', 0.1));
      settle();
      const after = arriving('node_4');
      expect(after).toBeDefined();
      expect(after).not.toBe(before);
      expect(liveImageAt(liveImageAt(after ?? '')?.image ?? '')?.params['mid']).toBe(0.1);
    });

    it('is none where nothing before has been generated', () => {
      settle();
      expect(arriving('node_3')).toBeUndefined();
    });

    it('lists the steps after one whose result follows that one’s settings live, the nearest first', () => {
      generated('node_1');
      settle();
      const followers = statuses.liveFollowers(['node_2']);
      expect(followers.map((follower) => [follower.path.join('/'), follower.port, follower.steps])).toEqual([
        ['node_3', 'out_image', 2],
        ['node_4', 'out_image', 3],
      ]);
      // each is what liveGiving draws, from the step whose settings change onwards
      const last = followers[1];
      const chain = last && statuses.liveGiving(last.path, last.port, new Map([['node_2', { mid: 0.1 }]]));
      expect(chain?.image).toBe(previewUrl(PICTURE));
      expect(chain?.steps.map((step) => step.params['mid'])).toEqual([0.1, 0.5, 0.5]);
      // and the last step has none after it
      expect(statuses.liveFollowers(['node_4'])).toEqual([]);
    });

    it('lists no step after one that is not worked out live, nor any where nothing arrives', () => {
      settle();
      // (nothing generated: there is no image for the first of them to be drawn on)
      expect(statuses.liveFollowers(['node_2'])).toEqual([]);
      generated('node_1');
      store.apply(addStep(newStep('tool_app_lightnessmask'), { column: 0, row: 1 }));
      store.apply(connect({ node: 'node_5', port: 'out_image' }, { node: 'node_3', port: 'in_mask' }));
      settle();
      // node_3 has a mask, which its kernel does not apply: it is not drawn live, and nothing is through it
      expect(statuses.liveFollowers(['node_2'])).toEqual([]);
      expect(statuses.liveFollowers(['node_3'])).toEqual([]);
    });

    it('is none through a step with a mask its kernel does not apply', () => {
      generated('node_1');
      store.apply(addStep(newStep('tool_app_lightnessmask'), { column: 0, row: 1 }));
      store.apply(connect({ node: 'node_5', port: 'out_image' }, { node: 'node_3', port: 'in_mask' }));
      settle();
      expect(arriving('node_3')).toBeDefined();
      expect(arriving('node_4')).toBeUndefined();
    });
  });

  describe('what a step gives while settings are being changed', () => {
    let store: WorkflowStore;
    let statuses: StepStatuses;
    let generations: Generations;
    const PICTURE = 'cd'.repeat(32);

    const generated = (...nodes: NodeId[]) => {
      const prints = fingerprints(flatten(store.document()));
      generations.receive(
        JSON.stringify(generatedEvent(nodes.map((node) => ({ node, fingerprint: prints.get(node) ?? '', image: PICTURE })))),
      );
      TestBed.tick();
    };
    const giving = (id: NodeId, drafts: Record<string, Record<string, unknown>>) =>
      statuses.liveGiving([id], 'out_image', new Map(Object.entries(drafts)));

    beforeEach(() => {
      store = TestBed.inject(WorkflowStore);
      generations = TestBed.inject(Generations);
      statuses = TestBed.inject(StepStatuses);
      // three Histogram transformation steps in a row, all of them generated
      for (let column = 0; column < 3; column++) store.apply(addStep(newStep('tool_siril_mtf'), { column, row: 0 }));
      store.apply(connect({ node: 'node_1', port: 'out_image' }, { node: 'node_2', port: 'in_image' }));
      store.apply(connect({ node: 'node_2', port: 'out_image' }, { node: 'node_3', port: 'in_image' }));
      generated('node_1', 'node_2', 'node_3');
    });

    it('is the steps from the one that is changed onwards, with the settings as they are being dragged', () => {
      // the last step itself: its settings as dragged, on the picture of the step before
      const own = giving('node_3', { node_3: { mid: 0.2 } });
      expect(own?.image).toBe(previewUrl(PICTURE));
      expect(own?.steps.map((step) => [step.tool, step.params['mid']])).toEqual([['tool_siril_mtf', 0.2]]);
      // a step before it: that one and the last, generated though they are, on the picture of the first
      const both = giving('node_3', { node_2: { mid: 0.3 } });
      expect(both?.image).toBe(previewUrl(PICTURE));
      const kept: Readonly<Record<string, unknown>> = store.document().graph.nodes['node_3']?.params ?? {};
      expect(both?.steps.map((step) => step.params['mid'])).toEqual([0.3, kept['mid']]);
      // nothing of it is in the workflow
      expect(statuses.arriving(['node_3'], 'in_image')).toBe(previewUrl(PICTURE));
    });

    it('goes through a blend, its other images had as they are, and one the change reaches drawn as a lane of the chain', () => {
      store.apply(addStep(newStep('tool_app_blend'), { column: 3, row: 0 }));
      store.apply(connect({ node: 'node_3', port: 'out_image' }, { node: 'node_4', port: 'in_a' }));
      store.apply(connect({ node: 'node_1', port: 'out_image' }, { node: 'node_4', port: 'in_b' }));
      generated('node_1', 'node_2', 'node_3', 'node_4');
      const chain = giving('node_4', { node_2: { mid: 0.3 } });
      expect(chain?.steps.map((step) => step.tool)).toEqual(['tool_siril_mtf', 'tool_siril_mtf', 'tool_app_blend']);
      // B is node_1's picture, the slots after it not connected
      expect(chain?.steps.at(-1)?.others).toEqual([previewUrl(PICTURE), undefined, undefined, undefined, undefined, undefined, undefined]);
      expect(statuses.liveFollowers(['node_2']).map((follower) => follower.path.join('/'))).toContain('node_4');
      // with another image from a step the drag changes, that one is a lane of the same drawing: a step of the chain
      store.apply(connect({ node: 'node_2', port: 'out_image' }, { node: 'node_4', port: 'in_c' }));
      TestBed.tick();
      const both = giving('node_4', { node_2: { mid: 0.3 } });
      expect(both?.steps.map((step) => step.tool)).toEqual(['tool_siril_mtf', 'tool_siril_mtf', 'tool_app_blend']);
      expect(both?.steps.at(-1)?.lanes).toEqual([undefined, { step: 0 }, undefined, undefined, undefined, undefined, undefined]);
      expect(both?.steps.at(-1)?.others?.[1]).toBeUndefined();
    });

    it('carries the stars of a stretch through the stretches after it into a blend, both images following a drag', () => {
      // node_1 → node_2 → node_3 on the image; the stars from node_1's picture through the Stars of node_2 and node_3; screened by node_4
      store.apply(addStep(newStep('tool_app_blend'), { column: 3, row: 0 }));
      store.apply(connect({ node: 'node_1', port: 'out_image' }, { node: 'node_2', port: 'in_stars' }));
      store.apply(connect({ node: 'node_2', port: 'out_stars' }, { node: 'node_3', port: 'in_stars' }));
      store.apply(connect({ node: 'node_3', port: 'out_image' }, { node: 'node_4', port: 'in_a' }));
      store.apply(connect({ node: 'node_3', port: 'out_stars' }, { node: 'node_4', port: 'in_b' }));
      generated('node_1');
      // not generated: the stars arriving at the blend are worked out live, from the stars and the image of each stretch
      const stars = statuses.arrivingLive(['node_4'], 'in_b');
      expect(stars && isLiveAddress(stars)).toBe(true);
      const at = stars === undefined ? undefined : liveImageAt(stars);
      expect(at?.tool).toBe('tool_siril_mtf');
      expect(at?.stars && isLiveAddress(at.stars)).toBe(true);
      expect(at?.steps).toBe(2);
      // a stretch dragged: the image drawn through the chain, and the stars beside it as a lane of the same drawing,
      // carried from the picture of node_1 through node_2 and node_3 into the blend's B
      const chain = giving('node_4', { node_2: { mid: 0.3 } });
      expect(chain?.steps.map((step) => step.tool)).toEqual(['tool_siril_mtf', 'tool_siril_mtf', 'tool_app_blend']);
      expect(chain?.image).toBe(previewUrl(PICTURE));
      expect(chain?.steps[0]?.stars).toBe(previewUrl(PICTURE));
      expect(chain?.steps[1]?.stars).toEqual({ step: 0, stars: true });
      expect(chain?.steps[2]?.lanes?.[0]).toEqual({ step: 1, stars: true });
      expect(chain?.steps[2]?.others?.[0]).toBeUndefined();
      // and a Pixel math of the stars alone into the blend's C: a third lane, a step of its own on the stars' lane
      store.apply(addStep(newStep('tool_siril_pm'), { column: 3, row: 1 }));
      store.apply(connect({ node: 'node_3', port: 'out_stars' }, { node: 'node_5', port: 'in_image' }));
      store.apply(connect({ node: 'node_5', port: 'out_image' }, { node: 'node_4', port: 'in_c' }));
      TestBed.tick();
      const three = giving('node_4', { node_2: { mid: 0.3 } });
      expect(three?.steps.map((step) => step.tool)).toEqual(['tool_siril_mtf', 'tool_siril_mtf', 'tool_siril_pm', 'tool_app_blend']);
      expect(three?.steps[2]?.flow).toEqual({ step: 1, stars: true });
      expect(three?.steps[3]?.flow).toEqual({ step: 1 });
      expect(three?.steps[3]?.lanes?.slice(0, 2)).toEqual([{ step: 1, stars: true }, { step: 2 }]);
      expect(statuses.liveFollowers(['node_2']).map((follower) => follower.path.join('/'))).toContain('node_4');
    });

    it('goes through a Split into Pixel math as one step, and into a blend on either of its images', () => {
      // node_3 → Split → Pixel math of its three channels → blend A; node_1 → a stretch of the stars → blend B
      store.apply(addStep(newStep('tool_siril_split'), { column: 3, row: 0 }));
      store.apply(addStep(newStep('tool_siril_pm'), { column: 4, row: 0 }));
      store.apply(addStep(newStep('tool_app_blend'), { column: 5, row: 0 }));
      store.apply(addStep(newStep('tool_siril_mtf'), { column: 3, row: 1 }));
      store.apply(setParam('node_5', 'expression', 'I1*0.5 + I2*0.3 + I3*0.2'));
      for (const [from, port, to, into] of [
        ['node_3', 'out_image', 'node_4', 'in_image'],
        ['node_4', 'out_r', 'node_5', 'in_image'],
        ['node_4', 'out_g', 'node_5', 'in_i2'],
        ['node_4', 'out_b', 'node_5', 'in_i3'],
        ['node_5', 'out_image', 'node_6', 'in_a'],
        ['node_1', 'out_image', 'node_7', 'in_image'],
        ['node_7', 'out_image', 'node_6', 'in_b'],
      ] as const)
        store.apply(connect({ node: from, port }, { node: to, port: into }));
      generated('node_1', 'node_2', 'node_3', 'node_4', 'node_5', 'node_6', 'node_7');
      // a stretch before the Split dragged: through it, Pixel math reading the channels of what arrives at the Split
      const through = giving('node_6', { node_2: { mid: 0.3 } });
      expect(through?.steps.map((step) => step.tool)).toEqual(['tool_siril_mtf', 'tool_siril_mtf', 'tool_siril_pm', 'tool_app_blend']);
      expect(through?.steps[2]?.views).toEqual({ I1: 0, I2: 1, I3: 2 });
      expect(statuses.liveFollowers(['node_2']).map((follower) => follower.path.join('/'))).toEqual(['node_3', 'node_5', 'node_6']);
      // the stars' stretch dragged: into the blend on B, A as it is
      const stars = giving('node_6', { node_7: { mid: 0.2 } });
      expect(stars?.image).toBe(previewUrl(PICTURE));
      expect(stars?.steps.map((step) => [step.tool, step.via])).toEqual([
        ['tool_siril_mtf', undefined],
        ['tool_app_blend', 1],
      ]);
      expect(stars?.steps[1]?.others).toEqual([previewUrl(PICTURE), undefined, undefined, undefined, undefined, undefined, undefined]);
      expect(statuses.liveFollowers(['node_7']).map((follower) => follower.path.join('/'))).toEqual(['node_6']);
    });

    it('goes through a Background neutralization, which measures the step before where it is; a step that needs the whole image starts on it worked out whole, or is not offered', () => {
      // node_3 → neutralization → a stretch; node_3 → Flatten large scales → a stretch
      store.apply(addStep(newStep('tool_app_neutralize'), { column: 3, row: 0 })); // 4
      store.apply(addStep(newStep('tool_siril_mtf'), { column: 4, row: 0 })); // 5
      store.apply(addStep(newStep('tool_app_flatten'), { column: 3, row: 1 })); // 6
      store.apply(addStep(newStep('tool_siril_mtf'), { column: 4, row: 1 })); // 7
      // node_3 → Channel combination R (node_1 on G) → Flatten large scales
      store.apply(addStep(newStep('tool_siril_rgbcomp'), { column: 3, row: 2 })); // 8
      store.apply(addStep(newStep('tool_app_flatten'), { column: 4, row: 2 })); // 9
      for (const [from, to, into] of [
        ['node_3', 'node_4', 'in_image'],
        ['node_4', 'node_5', 'in_image'],
        ['node_3', 'node_6', 'in_image'],
        ['node_6', 'node_7', 'in_image'],
        ['node_3', 'node_8', 'in_r'],
        ['node_1', 'node_8', 'in_g'],
        ['node_8', 'node_9', 'in_image'],
      ] as const)
        store.apply(connect({ node: from, port: 'out_image' }, { node: to, port: into }));
      generated('node_1', 'node_2', 'node_3', 'node_4', 'node_5', 'node_6', 'node_7', 'node_8', 'node_9');
      const through = giving('node_5', { node_3: { mid: 0.3 } });
      expect(through?.image).toBe(previewUrl(PICTURE));
      expect(through?.steps.map((step) => step.tool)).toEqual(['tool_siril_mtf', 'tool_app_neutralize', 'tool_siril_mtf']);
      // the Flatten is the first of its chain, on the stretch's result worked out whole with the drag in it
      const flattened = giving('node_7', { node_3: { mid: 0.3 } });
      expect(flattened && isLiveAddress(flattened.image)).toBe(true);
      expect(flattened?.steps.map((step) => step.tool)).toEqual(['tool_app_flatten', 'tool_siril_mtf']);
      // a Channel combination of two images is not worked out whole: nothing after the Flatten behind it follows the drag
      expect(giving('node_9', { node_3: { mid: 0.3 } })).toBeUndefined();
      const followers = statuses.liveFollowers(['node_3']).map((follower) => follower.path.join('/'));
      expect([...followers].sort()).toEqual(['node_4', 'node_5', 'node_6', 'node_7', 'node_8']);
      // where it is the step changed it is drawn on the picture of the step before, as ever
      const own = giving('node_9', { node_9: { share: 0.5 } });
      expect(own?.image).toBe(previewUrl(PICTURE));
      expect(own?.steps.map((step) => step.tool)).toEqual(['tool_app_flatten']);
    });

    it('goes through a Channel combination into a blend: one stretched channel on two of its images, or none on R', () => {
      // node_3 → combination R; node_1 → a stretch → combination G and B; combination → blend A; node_1 → blend B
      store.apply(addStep(newStep('tool_siril_mtf'), { column: 3, row: 1 })); // 4
      store.apply(addStep(newStep('tool_siril_rgbcomp'), { column: 4, row: 0 })); // 5
      store.apply(addStep(newStep('tool_app_blend'), { column: 5, row: 0 })); // 6
      for (const [from, to, into] of [
        ['node_3', 'node_5', 'in_r'],
        ['node_1', 'node_4', 'in_image'],
        ['node_4', 'node_5', 'in_g'],
        ['node_4', 'node_5', 'in_b'],
        ['node_5', 'node_6', 'in_a'],
        ['node_1', 'node_6', 'in_b'],
      ] as const)
        store.apply(connect({ node: from, port: 'out_image' }, { node: to, port: into }));
      generated('node_1', 'node_2', 'node_3', 'node_4', 'node_5', 'node_6');
      // a weight dragged: the combination of the three pictures, and the blend after it
      const own = giving('node_6', { node_5: { kG: 0.5 } });
      expect(own?.image).toBe(previewUrl(PICTURE));
      expect(own?.steps.map((step) => [step.tool, step.via])).toEqual([
        ['tool_siril_rgbcomp', undefined],
        ['tool_app_blend', undefined],
      ]);
      expect(own?.steps[0]?.params['kG']).toBe(0.5);
      expect(own?.steps[0]?.others).toEqual([previewUrl(PICTURE), previewUrl(PICTURE)]);
      expect(statuses.liveFollowers(['node_5']).map((follower) => follower.path.join('/'))).toEqual(['node_6']);
      // the stretch of the channel on G and B dragged: into the combination on G, the same step again for B, R as it is
      const second = giving('node_6', { node_4: { mid: 0.2 } });
      expect(second?.steps.map((step) => [step.tool, step.via])).toEqual([
        ['tool_siril_mtf', undefined],
        ['tool_siril_rgbcomp', 1],
        ['tool_app_blend', undefined],
      ]);
      expect(second?.steps[1]?.others).toEqual([previewUrl(PICTURE), undefined]);
      expect(second?.steps[1]?.lanes).toEqual([undefined, { step: 0 }]);
      expect(statuses.liveFollowers(['node_4']).map((follower) => follower.path.join('/'))).toEqual(['node_5', 'node_6']);
      // nothing on R: the chain starts on the first channel that has an image
      const onR = Object.entries(store.document().graph.edges).flatMap(([id, edge]) =>
        edge.to.node === 'node_5' && edge.to.port === 'in_r' ? [id] : [],
      );
      store.apply(removeItems({ nodes: [], edges: onR as never }));
      generated('node_1', 'node_2', 'node_3', 'node_4', 'node_5', 'node_6');
      const without = giving('node_6', { node_5: { kB: 2 } });
      expect(without?.steps.map((step) => [step.tool, step.via])).toEqual([
        ['tool_siril_rgbcomp', 1],
        ['tool_app_blend', undefined],
      ]);
      expect(without?.steps[0]?.others).toEqual([undefined, previewUrl(PICTURE)]);
    });

    it('goes through a Pixel math of two images (a palette of two channels) into a blend, whichever of the two changes', () => {
      // node_3 → Pixel math I1; node_1 → a stretch → Pixel math I2; Pixel math → blend A; node_1 → blend B (the stars)
      store.apply(addStep(newStep('tool_siril_mtf'), { column: 3, row: 1 })); // 4
      store.apply(addStep(newStep('tool_siril_pm'), { column: 4, row: 0 })); // 5
      store.apply(addStep(newStep('tool_app_blend'), { column: 5, row: 0 })); // 6
      for (const [field, value] of [
        ['singleExpression', false],
        ['expressionRed', 'max(I1, I2)'],
        ['expressionGreen', 'k*I1'],
        ['expressionBlue', 'k*I2'],
        ['parameters', 'k = 0.5'],
      ] as const)
        store.apply(setParam('node_5', field, value));
      for (const [from, to, into] of [
        ['node_3', 'node_5', 'in_image'],
        ['node_1', 'node_4', 'in_image'],
        ['node_4', 'node_5', 'in_i2'],
        ['node_5', 'node_6', 'in_a'],
        ['node_1', 'node_6', 'in_b'],
      ] as const)
        store.apply(connect({ node: from, port: 'out_image' }, { node: to, port: into }));
      generated('node_1', 'node_2', 'node_3', 'node_4', 'node_5', 'node_6');
      const rest = [undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined];
      // the formula's own number dragged: the formula on the two pictures, and the blend after it
      const own = giving('node_6', { node_5: { parameters: 'k = 0.8' } });
      expect(own?.image).toBe(previewUrl(PICTURE));
      expect(own?.steps.map((step) => [step.tool, step.via])).toEqual([
        ['tool_siril_pm', undefined],
        ['tool_app_blend', undefined],
      ]);
      expect(own?.steps[0]?.params['parameters']).toBe('k = 0.8');
      expect(own?.steps[0]?.others).toEqual([previewUrl(PICTURE), ...rest]);
      expect(statuses.liveFollowers(['node_5']).map((follower) => follower.path.join('/'))).toEqual(['node_6']);
      // the stretch of the second channel dragged: into the formula on I2, I1 as it is
      const second = giving('node_6', { node_4: { mid: 0.2 } });
      expect(second?.steps.map((step) => [step.tool, step.via])).toEqual([
        ['tool_siril_mtf', undefined],
        ['tool_siril_pm', 1],
        ['tool_app_blend', undefined],
      ]);
      expect(second?.steps[1]?.others).toEqual([previewUrl(PICTURE), ...rest]);
      expect(statuses.liveFollowers(['node_4']).map((follower) => follower.path.join('/'))).toEqual(['node_5', 'node_6']);
    });

    it('is none for a step that the change does not reach, or where a step on the way is not worked out live', () => {
      expect(giving('node_2', { node_3: { mid: 0.2 } })).toBeUndefined();
      // with something before the first step that has to be generated, and is changed
      store.apply(addStep(newStep('tool_app_lightnessmask'), { column: 0, row: 1 }));
      store.apply(connect({ node: 'node_4', port: 'out_image' }, { node: 'node_2', port: 'in_mask' }));
      TestBed.tick();
      expect(giving('node_3', { node_2: { mid: 0.3 } })).toBeUndefined();
    });
  });

  describe('working it out', () => {
    const WIDTH = 64;
    const HEIGHT = 40;
    const SAMPLES = sky(WIDTH * HEIGHT, 7);
    const PICTURE = '/api/pictures/base';
    const BASE: { values: PictureValues; statistics: PictureStatistics } = {
      values: { width: WIDTH, height: HEIGHT, channels: [SAMPLES] },
      statistics: { channels: [statisticsOf(SAMPLES)], stretch: { c0: 0, m: 0.01, c1: 1 } },
    };
    const stretch = (image: string, params: LiveImage['params'], kind: LiveImage['kind'] = 'stretched'): string =>
      liveAddressOf({ tool: 'tool_siril_mtf', params, image, mask: undefined, kind, steps: 1 + (liveImageAt(image)?.steps ?? 0) });

    /** A stretch's numbers as the settings of a Histogram transformation step. */
    const asLevels = (stretch: { c0: number; m: number; c1: number }) => ({ low: stretch.c0, mid: stretch.m, high: stretch.c1 });

    /** What PictureData does: a picture's address answered from what is kept, a live one from what is worked out. */
    function images(): { readonly worked: (address: string) => Promise<WorkedOut>; readonly made: string[] } {
      const kept = new Map<string, Promise<WorkedOut>>();
      const made: string[] = [];
      const worked = (address: string): Promise<WorkedOut> => {
        let found = kept.get(address);
        if (!found) {
          made.push(address);
          kept.set(address, (found = live.workOut(address)));
        }
        return found;
      };
      const arrived: Arrived = {
        whole: async (address) => (address === PICTURE ? BASE.values : (await worked(address)).values),
        statistics: async (address) => (address === PICTURE ? BASE.statistics : (await worked(address)).statistics),
      };
      const live = new LiveImages(arrived);
      return { worked, made };
    }

    it('gives what the step makes of every pixel, at full size', async () => {
      const first = { c0: 0.001, m: 0.02, c1: 1 };
      const { values, statistics, histogram } = await images().worked(stretch(PICTURE, asLevels(first)));
      const expected = SAMPLES.map((value) => stretched(first, value));
      expect(values.width).toBe(WIDTH);
      expect(values.height).toBe(HEIGHT);
      const [channel] = values.channels;
      expect(channel?.length).toBe(expected.length);
      expected.forEach((value, index) => expect(channel?.[index]).toBeCloseTo(value, 5));
      // what is kept beside it is of the result: its statistics as the engine works them out, its histogram
      const real = statisticsOf(Float32Array.from(channel ?? []));
      const [found] = statistics.channels;
      expect(found?.median).toBeCloseTo(real.median, 6);
      expect(found?.mad).toBeCloseTo(real.mad, 6);
      expect(found?.minimum).toBeCloseTo(real.minimum, 6);
      expect(found?.maximum).toBeCloseTo(real.maximum, 6);
      expect(found?.mean).toBeCloseTo(real.mean, 6);
      expect(histogram.bins).toBe(65536);
      expect(histogram.channels[0]?.reduce((sum, count) => sum + count, 0)).toBe(WIDTH * HEIGHT);
      // (the workflow says a stretch gives a stretched image: its picture is the image as it is)
      expect(statistics.stretch).toBeNull();
    });

    it('works a step out from the step before it, itself worked out, once', async () => {
      const first = { c0: 0.001, m: 0.02, c1: 1 };
      const second = { c0: 0.05, m: 0.4, c1: 0.9 };
      const { worked, made } = images();
      const between = stretch(PICTURE, asLevels(first));
      const last = stretch(between, asLevels(second));
      const { values } = await worked(last);
      const expected = SAMPLES.map((value) => stretched(second, stretched(first, value)));
      expected.forEach((value, index) => expect(values.channels[0]?.[index]).toBeCloseTo(value, 5));
      // asked for again, by the step before too: nothing is worked out again
      await worked(last);
      await worked(between);
      expect(made).toEqual([last, between]);
    });

    it('gives a step what it finds of the whole image arriving, worked out live itself: a background, a statistic', async () => {
      const colour: { values: PictureValues; statistics: PictureStatistics } = {
        values: { width: RUN_WIDTH, height: RUN_HEIGHT, channels: testImage() },
        statistics: { channels: testImage().map((channel) => statisticsOf(channel)), stretch: null },
      };
      const live: LiveImages = new LiveImages({
        whole: async (address) => (address === PICTURE ? colour.values : (await live.workOut(address)).values),
        statistics: async (address) => (address === PICTURE ? colour.statistics : (await live.workOut(address)).statistics),
      });
      const settings = RUNS[1]?.settings ?? { left: 0, top: 0, width: 0, height: 0, low: 0, high: 0.1 };
      const neutral = liveAddressOf({
        tool: 'tool_app_neutralize',
        params: { ...settings },
        image: PICTURE,
        mask: undefined,
        kind: 'linear',
        steps: 1,
      });
      const { values } = await live.workOut(neutral);
      const expected = colour.values.channels.map((channel) => new Float32Array(channel.length));
      renderNeutralize(colour.values.channels, neutralDrawing(colour.values, settings), expected);
      expect(values.channels).toEqual(expected);
      // a formula after it with the median of what arrives: the median of the neutralized image, as Siril has it
      const formula = liveAddressOf({
        tool: 'tool_siril_pm',
        params: { expression: 'I1 - med(I1)', singleExpression: true, rescale: false },
        image: neutral,
        mask: undefined,
        kind: 'linear',
        steps: 2,
      });
      const after = await live.workOut(formula);
      const [red] = expected;
      const median = Math.fround(
        Number(
          (sirilStatistic({ values: red ?? new Float32Array(0), width: RUN_WIDTH, height: RUN_HEIGHT }, 'median') ?? 0).toPrecision(6),
        ),
      );
      expect(after.values.channels[0]?.[5]).toBeCloseTo((red?.[5] ?? 0) - median, 6);
    });

    it('rejects an address that is not of a live image', async () => {
      await expect(images().worked('live:none')).rejects.toThrow('not an image that is worked out live');
    });
  });

  it('counts a channel as the engine does: a sample at the level it rounds to', () => {
    const counted = countedChannel(Float32Array.from([0, 0.5, 1, 2, -1, NaN, 1 / 65535]));
    expect(counted.bins[0]).toBe(2);
    expect(counted.bins[1]).toBe(1);
    expect(counted.bins[32768]).toBe(1);
    expect(counted.bins[65535]).toBe(2);
    expect(counted.minimum).toBe(-1);
    expect(counted.maximum).toBe(2);
    expect(counted.mean).toBeCloseTo((0.5 + 1 + 2 - 1 + 1 / 65535) / 6, 6);
  });

  it('gives a screen stretch only to an image that is still linear', () => {
    const dark = [{ median: 0.002, mad: 0.0005, minimum: 0, maximum: 1, mean: 0.003 }];
    const bright = [{ median: 0.2, mad: 0.05, minimum: 0, maximum: 1, mean: 0.25 }];
    expect(screenStretchOf({ kind: 'linear' }, dark, true)).not.toBeNull();
    expect(screenStretchOf({ kind: 'stretched' }, dark, true)).toBeNull();
    expect(screenStretchOf({ kind: 'linear' }, bright, true)).toBeNull();
    // (the workflow says nothing: as what it was made from)
    expect(screenStretchOf({ kind: 'unknown' }, dark, true)).not.toBeNull();
    expect(screenStretchOf({ kind: 'unknown' }, dark, false)).toBeNull();
  });

  it('cuts a part out of an image as the server does: every pixel, or every n-th of a large one', () => {
    const values: PictureValues = { width: 6, height: 4, channels: [Float32Array.from({ length: 24 }, (_, i) => i)] };
    expect(partOf(values, { left: 1, top: 1, right: 4, bottom: 3 })).toEqual({
      width: 3,
      height: 2,
      channels: [Float32Array.from([7, 8, 9, 13, 14, 15])],
    });
    // (no more than 6 samples of 24: every second pixel each way)
    expect(partOf(values, { left: 0, top: 0, right: 6, bottom: 4 }, 6)).toEqual({
      width: 3,
      height: 2,
      channels: [Float32Array.from([0, 2, 4, 12, 14, 16])],
    });
  });
});
