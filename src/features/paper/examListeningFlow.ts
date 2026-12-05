import type { PracticeQuestion } from "../../shared/api/content";

/**
 * How one listening question runs in the exam room, the way the recording runs in the real sitting:
 * the audio plays, there may be a silent stretch to read the choices in the middle, and when the audio is over the
 * learner gets a time to answer before the exam moves on by itself.
 */
export type FlowStep = { kind: "play"; startMs: number; endMs: number } | { kind: "read"; ms: number };

/** Time to read the choices of an N2 問題2 (ポイント理解) question, after the question is read and before the talk starts. */
export const N2_CHOICE_READING_MS = 20_000;
/** The recording's own silence after a question is trusted between these limits when it is used as the time to answer. */
const ANSWER_MIN_MS = 6_000;
const ANSWER_MAX_MS = 15_000;
/** Used for the last question of a part and whenever the recording gives no better guide. */
const ANSWER_DEFAULT_MS = 10_000;
/** A little of the silence round a cut is kept so a word is not clipped. */
const CUT_PAD_MS = 250;

type Source = Record<string, unknown> | undefined;

const isNarrator = (speakerId: string): boolean => speakerId === "narrator";

/** Whether the question is an N2 問題2: the question is read, then the choices are read in silence, then the talk. */
export function hasChoiceReading(source: Source, sectionOrder: number): boolean {
  return String(source?.level ?? "").toUpperCase() === "N2" && sectionOrder === 2;
}

/**
 * The steps that play one question. For an N2 問題2 the recording is cut where the narrator's question ends and the
 * talk begins, and a silent stretch of 20 seconds is put there; a recording that already holds that silence plays through.
 */
export function planQuestion(question: PracticeQuestion, readsChoices: boolean): FlowStep[] {
  const whole: FlowStep = { kind: "play", startMs: question.audio.start_ms, endMs: question.audio.end_ms };
  if (!readsChoices) return [whole];
  const timed = question.segments.filter((s) => typeof s.start_ms === "number" && typeof s.end_ms === "number");
  const talk = timed.findIndex((s, i) => i > 0 && !isNarrator(s.speaker_id));
  if (talk < 1) return [whole];
  const asked = timed[talk - 1]!;
  const begins = timed[talk]!;
  const gap = begins.start_ms! - asked.end_ms!;
  if (gap >= N2_CHOICE_READING_MS) return [whole];
  const middle = asked.end_ms! + Math.max(0, gap) / 2;
  const cutAt = Math.min(asked.end_ms! + CUT_PAD_MS, middle);
  const resumeAt = Math.max(begins.start_ms! - CUT_PAD_MS, middle);
  return [
    { kind: "play", startMs: question.audio.start_ms, endMs: cutAt },
    { kind: "read", ms: N2_CHOICE_READING_MS },
    { kind: "play", startMs: resumeAt, endMs: question.audio.end_ms },
  ];
}

/**
 * How long the learner has to answer once a question's audio is over: the silence the recording leaves before the next
 * question, kept within sensible limits, or a default when there is no next question in the recording.
 */
export function answerWindowMs(current: PracticeQuestion, next: PracticeQuestion | undefined): number {
  if (!next) return ANSWER_DEFAULT_MS;
  const gap = next.audio.start_ms - current.audio.end_ms;
  if (!Number.isFinite(gap) || gap <= 0) return ANSWER_DEFAULT_MS;
  return Math.min(ANSWER_MAX_MS, Math.max(ANSWER_MIN_MS, gap));
}
