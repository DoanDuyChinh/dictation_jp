import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MemoryRouter } from "react-router-dom";
import type { PracticePackage } from "../../shared/api/content";
import { UiLanguageProvider } from "../../shared/i18n/UiLanguageContext";
import { getExam, markExamPlayed, setExamCursor, startExam, type ExamSession } from "../../shared/storage/paperExamStore";
import { ExamListeningRunner } from "./ExamListeningRunner";

type Listener = (e: { type: string }) => void;
const listeners = new Set<Listener>();
const engine = {
  subscribe: (l: Listener) => {
    listeners.add(l);
    return () => listeners.delete(l);
  },
  getCurrentTimeMs: () => 0,
};
let audioState: "idle" | "playing" = "idle";
const playSegment = vi.fn(async () => undefined);
vi.mock("../../shared/audio/useAudioEngine", () => ({
  useAudioEngine: () => ({
    engine,
    get state() {
      return audioState;
    },
    load: vi.fn(async () => undefined),
    playSegment,
    resume: vi.fn(async () => undefined),
    seek: vi.fn(),
    pause: vi.fn(),
  }),
}));

const emit = (type: string) => act(() => listeners.forEach((l) => l({ type })));
/** The recording reaches the end of the stretch that was last asked for. */
const audioEnds = () => emit("segmentend");

const seg = (speaker_id: string, start_ms: number, end_ms: number) => ({ id: `s${start_ms}`, order: 1, speaker_id, start_ms, end_ms, text: { ja: "" }, timing_status: "verified" });
const question = (id: string, start: number, segments: ReturnType<typeof seg>[] = []) => ({
  id,
  order: 1,
  type: "listening_multiple_choice",
  audio: { start_ms: start, end_ms: start + 40_000 },
  prompt: { ja: "質問は？" },
  choice_display_mode: "text" as const,
  choices: [
    { id: "1", text: { ja: "答えA" } },
    { id: "2", text: { ja: "答えB" } },
  ],
  segments,
});

function packageOf(level: string, order: number): PracticePackage {
  const talk = (at: number) => [seg("narrator", at + 1000, at + 6000), seg("narrator", at + 7000, at + 13000), seg("male", at + 19000, at + 30000)];
  return {
    id: "l",
    title: { ja: "テスト" },
    source: { level },
    audio_url: "/api/audio/l",
    speakers: [],
    sections: [{ id: "sec", order, title: { ja: `問題${order}` }, questions: [question("q1", 0, talk(0)), question("q2", 52_000, talk(52_000)), question("q3", 104_000, talk(104_000))] }],
  };
}

function renderRunner(practice: PracticePackage, session: ExamSession) {
  const onChange = vi.fn();
  render(
    <MemoryRouter>
      <UiLanguageProvider>
        <ExamListeningRunner lessonId="l" practice={practice} session={session} onChange={onChange} />
      </UiLanguageProvider>
    </MemoryRouter>,
  );
  return onChange;
}

const tick = (ms: number) => act(() => void vi.advanceTimersByTime(ms));
const calls = () => playSegment.mock.calls.map((c) => (c as unknown as [{ startMs: number; endMs: number }])[0]);

beforeEach(() => {
  vi.useFakeTimers();
  localStorage.clear();
  window.scrollTo = vi.fn();
  playSegment.mockClear();
  listeners.clear();
  audioState = "idle";
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe("ExamListeningRunner flow", () => {
  it("moves on to the next question by itself once the audio is over and the time to answer has passed", async () => {
    renderRunner(packageOf("N3", 1), startExam("l", "listening", 40));
    expect(calls()).toEqual([{ startMs: 0, endMs: 40_000 }]);
    await audioEnds();
    // 52000 - 40000 = 12 s of silence in the recording is the time to answer
    await tick(11_000);
    expect(calls()).toHaveLength(1);
    await tick(1_500);
    expect(calls()).toEqual([
      { startMs: 0, endMs: 40_000 },
      { startMs: 52_000, endMs: 92_000 },
    ]);
  });

  it("shows the count down to the next question while it waits", async () => {
    renderRunner(packageOf("N3", 1), startExam("l", "listening", 40));
    await audioEnds();
    await tick(250);
    expect(screen.getByText(/tự chuyển câu sau · 12s/i)).toBeTruthy();
  });

  it("does not move on when the learner goes to another question first", async () => {
    renderRunner(packageOf("N3", 1), startExam("l", "listening", 40));
    await audioEnds();
    fireEvent.click(screen.getByRole("button", { name: /Câu sau/ }));
    // the learner's own move opens question 2, which plays on its own
    expect(calls()).toHaveLength(2);
    await tick(20_000);
    expect(calls()).toHaveLength(2);
  });

  it("gives an N2 問題2 question 20 seconds to read the choices between the question and the talk", async () => {
    renderRunner(packageOf("N2", 2), startExam("l", "listening", 40));
    // the narrator's question ends at 13000; the talk starts at 19000
    expect(calls()).toEqual([{ startMs: 0, endMs: 13_250 }]);
    await audioEnds();
    await tick(250);
    expect(screen.getByText(/Thời gian đọc đáp án · 20s/)).toBeTruthy();
    await tick(19_000);
    expect(calls()).toHaveLength(1);
    await tick(1_500);
    expect(calls()).toEqual([
      { startMs: 0, endMs: 13_250 },
      { startMs: 18_750, endMs: 40_000 },
    ]);
  });

  it("plays other parts straight through", () => {
    renderRunner(packageOf("N2", 1), startExam("l", "listening", 40));
    expect(calls()).toEqual([{ startMs: 0, endMs: 40_000 }]);
  });

  it("counts a question as heard once its audio is playing", async () => {
    renderRunner(packageOf("N3", 1), startExam("l", "listening", 40));
    audioState = "playing";
    await tick(300);
    expect(getExam("l")?.played).toEqual({ q1: true });
  });

  it("stops after the last question and says the listening is over", async () => {
    const exam = startExam("l", "listening", 40);
    markExamPlayed("l", "q1");
    markExamPlayed("l", "q2");
    setExamCursor("l", "q3");
    renderRunner(packageOf("N3", 1), getExam("l") ?? exam);
    await audioEnds();
    await tick(250);
    expect(screen.getByText(/Đã hết phần nghe/)).toBeTruthy();
    await tick(30_000);
    expect(calls()).toHaveLength(1);
  });
});
