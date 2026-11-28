// The pieces of the real preview that a gradient tool is judged with: the hard stretch (picture/hardstretch.ts),
// the real values of the pictures of a preview, and the even crop of a mosaic.
import assert from "node:assert/strict";
import { test } from "node:test";
import { HARDEST, hardness, hardStretch } from "../src/picture/hardstretch.ts";
import { autoStretch, SCREEN_STRETCH, stretched } from "../src/picture/stretch.ts";
import { isRealPreview, realPreviewValuesUrl } from "../src/realpreview.ts";
import { evenBox, REAL_PREVIEWS, VALUES_SIZE } from "../src/tool/realpreview.ts";

test("the hard stretch goes from the screen stretch at 0 to the hardest at 1, in a straight line, and no further", () => {
  assert.deepEqual(hardness(0), SCREEN_STRETCH);
  assert.deepEqual(hardness(1), HARDEST);
  const half = hardness(0.5);
  assert.ok(Math.abs(half.shadowsClip - (-2.8 + -1) / 2) < 1e-12);
  assert.ok(Math.abs(half.targetBackground - (0.25 + 0.5) / 2) < 1e-12);
  assert.deepEqual(hardness(-3), SCREEN_STRETCH);
  assert.deepEqual(hardness(7), HARDEST);
  assert.deepEqual(hardness(Number.NaN), SCREEN_STRETCH);
});

test("a harder stretch clips closer to the background and lifts it higher: a slope of a fraction of the noise shows", () => {
  // a sky at 0.01 with a MAD of 0.0005 (a standard deviation of 0.00074)
  const sky = [{ median: 0.01, mad: 0.0005 }];
  assert.deepEqual(hardStretch(sky, 0), autoStretch(sky));
  const soft = hardStretch(sky, 0);
  const hard = hardStretch(sky, 1);
  if (!soft || !hard) throw new Error("nothing to stretch");
  // the background is where each puts it (to within the clipped shadows' share)
  assert.ok(Math.abs(stretched(soft, 0.01) - 0.25) < 0.005);
  assert.ok(Math.abs(stretched(hard, 0.01) - 0.5) < 0.005);
  // the shadows: one standard deviation below
  assert.ok(Math.abs(hard.c0 - (0.01 - 0.0005 * 1.4826)) < 1e-12);
  // a residual gradient of half a standard deviation is a far bigger step of brightness under the hard one
  const step = (s: typeof hard): number => stretched(s, 0.01 + 0.00037) - stretched(s, 0.01);
  assert.ok(step(hard) > 3 * step(soft), `${step(hard)} against ${step(soft)}`);
  // linked channels: one stretch from their averages, as the screen stretch is
  const colour = hardStretch(
    [
      { median: 0.01, mad: 0.0005 },
      { median: 0.02, mad: 0.0005 },
      { median: 0.03, mad: 0.0005 },
    ],
    1,
  );
  assert.deepEqual(colour, autoStretch([{ median: 0.02, mad: 0.0005 }], HARDEST));
  assert.equal(hardStretch([], 1), null);
});

test("a preview's pictures may say where their real values are, which an older answer does not", () => {
  const answer = {
    status: "done",
    id: "k",
    pictures: [{ name: "before", label: "Before", url: "/api/previews/k/before.jpg", values: realPreviewValuesUrl("k", "before") }],
    width: 800,
    height: 533,
    imageWidth: 2400,
    imageHeight: 1600,
    factor: 3,
    linear: true,
    message: null,
    cached: false,
  };
  assert.ok(isRealPreview(answer));
  assert.equal(realPreviewValuesUrl("k", "before"), "/api/previews/k/before.values");
  assert.ok(isRealPreview({ ...answer, pictures: [{ name: "before", label: "Before", url: "/api/previews/k/before.jpg" }] }));
  assert.ok(!isRealPreview({ ...answer, pictures: [{ name: "before", label: "Before", url: "u", values: 3 }] }));
  assert.equal(VALUES_SIZE, 1024);
});

test("a crop of a mosaic starts on even pixels, its size kept", () => {
  assert.deepEqual(evenBox({ left: 2745, top: 1745, right: 3257, bottom: 2257 }), { left: 2744, top: 1744, right: 3256, bottom: 2256 });
  const even = { left: 2744, top: 1744, right: 3256, bottom: 2257 };
  assert.deepEqual(evenBox(even), even);
  assert.deepEqual(evenBox({ left: 1, top: 0, right: 34, bottom: 32 }), { left: 0, top: 0, right: 33, bottom: 32 });
});

test("the background extraction is previewed on the whole image reduced, with the real values of its pictures", () => {
  const spec = REAL_PREVIEWS["tool_siril_subsky"];
  assert.deepEqual(spec?.forms, ["reduced"]);
  assert.equal(spec?.values, true);
  // (the samples are counted per line, not in pixels: nothing of it is divided with the image)
  assert.equal(spec?.scaled, undefined);
  assert.equal(spec?.pictures, undefined);
  // no tool is previewed on a mosaic, whose crop would have to start on even pixels
  for (const [id, entry] of Object.entries(REAL_PREVIEWS)) assert.equal(entry.evenCrop, undefined, id);
});
