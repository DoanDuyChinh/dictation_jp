import { describe, expect, it } from "vitest";
import type { PracticeQuestion } from "../../shared/api/content";
import { answerWindowMs, hasChoiceReading, N2_CHOICE_READING_MS, planQuestion } from "./examListeningFlow";

const seg = (speaker_id: string, start_ms: number, end_ms: number) => ({ id: `${speaker_id}${start_ms}`, order: 1, speaker_id, start_ms, end_ms, text: { ja: "" }, timing_status: "verified" });
const question = (start: number, end: number, segments: PracticeQuestion["segments"] = []): PracticeQuestion => ({
  id: "q",
  order: 1,
  type: "listening_multiple_choice",
  audio: { start_ms: start, end_ms: end },
  segments,
});

describe("hasChoiceReading", () => {
  it("is the second part of an N2 sitting only", () => {
    expect(hasChoiceReading({ level: "N2" }, 2)).toBe(true);
    expect(hasChoiceReading({ level: "n2" }, 2)).toBe(true);
    expect(hasChoiceReading({ level: "N2" }, 1)).toBe(false);
    expect(hasChoiceReading({ level: "N3" }, 2)).toBe(false);
    expect(hasChoiceReading(undefined, 2)).toBe(false);
  });
});

describe("planQuestion", () => {
  const talk = [seg("narrator", 1000, 6000), seg("narrator", 7000, 13000), seg("male", 19300, 24000), seg("female", 24500, 30000), seg("narrator", 35000, 40000)];

  it("plays a question through when it needs no time to read the choices", () => {
    expect(planQuestion(question(500, 40000, talk), false)).toEqual([{ kind: "play", startMs: 500, endMs: 40000 }]);
  });

  it("puts 20 seconds to read the choices between the narrator's question and the talk", () => {
    expect(planQuestion(question(500, 40000, talk), true)).toEqual([
      { kind: "play", startMs: 500, endMs: 13250 },
      { kind: "read", ms: N2_CHOICE_READING_MS },
      { kind: "play", startMs: 19050, endMs: 40000 },
    ]);
  });

  it("leaves a recording that already holds the silence as it is", () => {
    const long = [seg("narrator", 1000, 6000), seg("narrator", 7000, 13000), seg("male", 36600, 40000)];
    expect(planQuestion(question(500, 60000, long), true)).toEqual([{ kind: "play", startMs: 500, endMs: 60000 }]);
  });

  it("does not overlap the two stretches when the talk follows the question at once", () => {
    const tight = [seg("narrator", 1000, 6000), seg("narrator", 7000, 13000), seg("male", 13100, 20000)];
    const [a, , b] = planQuestion(question(500, 40000, tight), true) as Array<{ startMs: number; endMs: number }>;
    expect(a!.endMs).toBeLessThanOrEqual(b!.startMs);
    expect(a!.endMs).toBeGreaterThan(13000);
  });

  it("plays through when the segments carry no usable timing", () => {
    expect(planQuestion(question(500, 40000, []), true)).toEqual([{ kind: "play", startMs: 500, endMs: 40000 }]);
    expect(planQuestion(question(500, 40000, [seg("narrator", 1000, 6000)]), true)).toHaveLength(1);
  });
});

describe("answerWindowMs", () => {
  it("is the silence the recording leaves before the next question", () => {
    expect(answerWindowMs(question(0, 100_000), question(112_300, 150_000))).toBe(12_300);
  });
  it("is kept within limits and has a default for the last question", () => {
    expect(answerWindowMs(question(0, 100_000), question(101_000, 150_000))).toBe(6_000);
    expect(answerWindowMs(question(0, 100_000), question(160_000, 170_000))).toBe(15_000);
    expect(answerWindowMs(question(0, 100_000), undefined)).toBe(10_000);
  });
});
