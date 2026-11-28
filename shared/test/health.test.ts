import assert from "node:assert/strict";
import { test } from "node:test";
import {
  AT_ZERO,
  blockMedians,
  BLOWN,
  healthFindings,
  healthOf,
  isImageHealth,
  measuredHealth,
  sharePercent,
  skyAndSubject,
  worstOf,
  type HealthFinding,
  type ImageHealth,
} from "../src/picture/health.ts";
import { HISTOGRAM_BINS, type PictureValues } from "../src/picture/values.ts";

/** A picture of `width` × `height` whose every channel is `level(x, y)`. */
function picture(width: number, height: number, channels: number, level: (x: number, y: number, channel: number) => number): PictureValues {
  return {
    width,
    height,
    channels: Array.from({ length: channels }, (_, channel) =>
      Float32Array.from({ length: width * height }, (_, at) => level(at % width, Math.floor(at / width), channel)),
    ),
  };
}

const of = (found: readonly HealthFinding[], kind: HealthFinding["kind"]): HealthFinding => {
  const one = found.find((finding) => finding.kind === kind);
  assert.ok(one, `a finding of ${kind}`);
  return one;
};

const health = (over: Partial<ImageHealth>): ImageHealth => ({ atZero: [0], blown: [0], sky: [0.09], subject: [0.5], ...over });

test("the sky is the darkest blocks and the subject the brightest, a star in a block left out", () => {
  // a dark sky with a bright patch in its upper left corner, and one very bright pixel in the sky
  const values = picture(120, 80, 3, (x, y, channel) => (x < 20 && y < 20 ? 0.6 + channel * 0.1 : x === 100 && y === 60 ? 1 : 0.1));
  const blocks = blockMedians(values);
  assert.equal(blocks.columns, 12);
  assert.equal(blocks.rows, 8);
  const { sky, subject } = skyAndSubject(blocks);
  assert.deepEqual(
    sky.map((level) => Number(level.toFixed(4))),
    [0.1, 0.1, 0.1],
  );
  assert.deepEqual(
    subject.map((level) => Number(level.toFixed(4))),
    [0.6, 0.7, 0.8],
  );
  // of a block's pixels an even grid will do, for a map made with every movement of a slider
  assert.deepEqual(skyAndSubject(blockMedians(values, 16)), { sky, subject });
});

test("the health of an image is counted in its histogram and read off its reduced values", () => {
  const counts = new Uint32Array(HISTOGRAM_BINS);
  counts[0] = 50;
  counts[Math.round(0.1 * 65535)] = 900;
  counts[65535] = 30;
  counts[Math.round(BLOWN * 65535)] = 20;
  const values = picture(24, 16, 1, () => 0.1);
  const stretched = measuredHealth({
    statistics: { channels: [], stretch: null },
    histogram: { bins: HISTOGRAM_BINS, channels: [counts] },
    values,
  });
  assert.deepEqual(stretched.atZero, [0.05]);
  assert.deepEqual(stretched.blown, [0.05]);
  assert.deepEqual(
    stretched.sky?.map((level) => Number(level.toFixed(4))),
    [0.1],
  );
  assert.ok(isImageHealth(stretched));
  // a picture that was given a screen stretch is of a linear image: its sky and subject say nothing
  const linear = measuredHealth({
    statistics: { channels: [], stretch: { c0: 0, m: 0.01, c1: 1 } },
    histogram: { bins: HISTOGRAM_BINS, channels: [counts] },
    values,
  });
  assert.deepEqual(linear, { atZero: [0.05], blown: [0.05], sky: null, subject: null });
  assert.ok(isImageHealth(linear));
  assert.ok(AT_ZERO > 0 && Math.round(AT_ZERO * 0.999 * 65535) === 0 && Math.round(AT_ZERO * 1.001 * 65535) === 1);
});

test("blown and crushed are trouble when there is more than a trace and the step made it", () => {
  const fine = healthFindings(health({ blown: [0.0004], atZero: [0] }));
  assert.equal(of(fine, "blown").level, "fine");
  assert.equal(of(fine, "blown").value, "0.04 %");
  assert.equal(of(fine, "crushed").level, "fine");
  assert.equal(of(fine, "crushed").value, "0 %");

  // with nothing to hold it against, more than a trace is said and nobody blamed
  const alone = healthFindings(health({ atZero: [0.02, 0.001, 0.0], blown: [0, 0, 0], sky: [0.09, 0.09, 0.09], subject: [0.5, 0.5, 0.5] }));
  assert.equal(of(alone, "crushed").level, "note");
  assert.equal(of(alone, "crushed").value, "2.0 %");
  assert.equal(of(alone, "crushed").said, undefined);
  assert.match(of(alone, "crushed").title, /R 2\.0 %, G 0\.10 %, B 0 %/);

  // more than arrived: this step did it
  const grown = healthFindings(health({ blown: [0.014] }), health({ blown: [0.0002] }));
  assert.equal(of(grown, "blown").level, "warning");
  assert.equal(of(grown, "blown").said, "was 0.02 %");

  // no more than arrived: said, but not this step's doing
  const arrived = healthFindings(health({ blown: [0.014] }), health({ blown: [0.014] }));
  assert.equal(of(arrived, "blown").level, "note");
  assert.equal(of(arrived, "blown").said, "as it arrived");

  // held against an image of other channels too, by the channel that has most
  const other = healthFindings(health({ blown: [0.014] }), health({ blown: [0.014, 0.002, 0] }));
  assert.equal(of(other, "blown").level, "note");
  // and against several images: the most any of them has
  const several = worstOf([health({ blown: [0.0001], atZero: [0.02] }), health({ blown: [0.014, 0, 0], atZero: [0, 0, 0] })]);
  assert.deepEqual(several, { atZero: [0.02], blown: [0.014], sky: null, subject: null });
  assert.equal(of(healthFindings(health({ blown: [0.014], atZero: [0.03] }), several), "blown").level, "note");
  assert.equal(of(healthFindings(health({ blown: [0.014], atZero: [0.03] }), several), "crushed").level, "warning");
  assert.equal(worstOf([]), undefined);
});

test("where the sky and the subject sit is only ever a note", () => {
  const usual = healthFindings(health({ sky: [0.09, 0.09, 0.092], subject: [0.5, 0.6, 0.4] }));
  assert.equal(of(usual, "sky").level, "fine");
  assert.equal(of(usual, "sky").value, "0.091");
  assert.equal(of(usual, "subject").level, "fine");
  assert.equal(of(usual, "subject").value, "0.50");

  const off = healthFindings(health({ sky: [0.25, 0.25, 0.31], subject: [0.2, 0.2, 0.2] }));
  assert.equal(of(off, "sky").level, "note");
  assert.equal(of(off, "sky").said, "bright, B +15 %");
  assert.equal(of(off, "subject").level, "note");
  assert.equal(of(off, "subject").said, "dim");

  assert.equal(of(healthFindings(health({ sky: [0.02], subject: [0.9] })), "sky").said, "dark");
  assert.equal(of(healthFindings(health({ sky: [0.02], subject: [0.9] })), "subject").said, "bright");

  // a linear image has neither
  assert.deepEqual(
    healthFindings(health({ sky: null, subject: null })).map((finding) => finding.kind),
    ["blown", "crushed"],
  );
});

test("a share is said in as few digits as tell it", () => {
  assert.equal(sharePercent(0), "0 %");
  assert.equal(sharePercent(0.00001), "under 0.01 %");
  assert.equal(sharePercent(0.0031), "0.31 %");
  assert.equal(sharePercent(0.124), "12.4 %");
  assert.deepEqual(
    healthOf(
      { atZero: [0.5], blown: [0] },
      picture(4, 4, 1, () => 0.2),
      true,
    ),
    {
      atZero: [0.5],
      blown: [0],
      sky: null,
      subject: null,
    },
  );
});
