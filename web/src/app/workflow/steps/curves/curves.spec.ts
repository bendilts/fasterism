// The Curves sketch (curves-render.ts, by the sketch engine's workers) against what Siril 1.4.4 gave for the
// lines the step is run as (curves.siril.ts): to the last bit, on a greyscale image and on a colour one with
// red and blue curved.
import { Sketcher } from '../sketch/sketcher';
import { RUNS } from './curves.siril';
import { COLOUR, GREY, settingsOf, sirilOf, WIDTH } from './curves-testing';

describe('the Curves sketch against Siril', () => {
  for (const run of RUNS) {
    for (const image of ['grey', 'redBlue'] as const) {
      it(`gives what Siril gave: ${run.name} (${run.interpolation}), ${image === 'grey' ? 'a greyscale image' : 'red and blue of a colour one'}`, async () => {
        const drawn = await new Sketcher({ gpu: false }).draw(
          { kernel: 'curves', params: settingsOf(run, image === 'redBlue'), images: [image === 'grey' ? GREY : COLOUR] },
          { width: WIDTH, height: 1 },
        );
        const siril = sirilOf(run, image);
        expect(drawn.shown.length).toBe(siril.length);
        siril.forEach((channel, c) => expect([...(drawn.shown[c] ?? [])]).toEqual(channel.map((value) => Math.fround(value))));
      });
    }
  }
});
