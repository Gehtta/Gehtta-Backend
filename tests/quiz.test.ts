import assert from "node:assert/strict";
import { test } from "node:test";
import { QUALITIES, QUIZ_QUESTIONS, styleFor } from "../src/modules/users/quiz";

const answersFrom = (picks: number[]) =>
  Object.fromEntries(picks.map((pick, i) => [String(i), QUIZ_QUESTIONS[i].options[pick]]));

// The same 20,000 made-up people every run, each answering at random
let seed = 7;
const roll = () => {
  seed = (seed * 1103515245 + 12345) % 2147483648;
  return Math.floor((seed / 2147483648) * 4);
};
const SAMPLE = Array.from({ length: 20000 }, () => Array.from({ length: 10 }, roll));

test("no style is favoured: each leads for roughly one in seven sets of answers", () => {
  const leads = new Map<string, number>();
  const results = new Set<string>();
  for (const picks of SAMPLE) {
    const style = styleFor(answersFrom(picks));
    leads.set(style.scores[0].quality, (leads.get(style.scores[0].quality) ?? 0) + 1);
    results.add(style.title + style.text);
  }
  for (const quality of QUALITIES) {
    const share = (leads.get(quality) ?? 0) / SAMPLE.length;
    assert.ok(share > 0.11 && share < 0.18, `${quality} leads ${Math.round(share * 100)}% of the time`);
  }
  assert.equal(results.size, 42);
});

test("answers that all point one way give that style", () => {
  const talker = styleFor(answersFrom([0, 0, 0, 0, 3, 0, 0, 0, 1, 3]));
  assert.equal(talker.scores[0].quality, "warmth");
  const explorer = styleFor(answersFrom([2, 2, 1, 2, 1, 3, 3, 2, 0, 0]));
  assert.equal(explorer.scores[0].quality, "adventurousness");
  const plain = styleFor(answersFrom([1, 1, 3, 3, 2, 3, 2, 1, 3, 1]));
  assert.equal(plain.scores[0].quality, "pace");
});

test("scores run from 0 to 100, strongest first, and every question counts", () => {
  const { scores } = styleFor(answersFrom([0, 1, 2, 3, 0, 1, 2, 3, 0, 1]));
  assert.equal(scores.length, 7);
  for (const [i, { score }] of scores.entries()) {
    assert.ok(score >= 0 && score <= 100);
    if (i) assert.ok(score <= scores[i - 1].score);
  }
  const missing = answersFrom([0, 1, 2, 3, 0, 1, 2, 3, 0, 1]);
  delete missing["4"];
  assert.throws(() => styleFor(missing), /Question 5/);
});
