import { refreshMyScore } from "./myScoreStore";
import type { ExamResult, ExamScope, JlptScore } from "../api/paper";
import { apiUrl } from "../env";

/**
 * A timed sitting of a lesson's written part ("phòng thi"). The deadline is a timestamp, so a
 * reload or a closed tab does not stop the clock; answers are kept as they are picked.
 */
export const PAPER_EXAM_KEY = "jd.paper_exam.v1";
const LAST_MINUTES_KEY = "jd.paper_exam_minutes.v1";
/** One line per submitted sitting, kept after the lesson's current session is replaced by a new one. */
export const PAPER_EXAM_HISTORY_KEY = "jd.paper_exam_history.v1";
const HISTORY_LIMIT = 200;
/** Only the newest sittings keep their per-question result (to open them again); older ones keep the score line. */
const DETAIL_LIMIT = 30;

export const PRESET_MINUTES = [20, 25, 35, 40, 60] as const;
export const MIN_MINUTES = 1;
export const MAX_MINUTES = 180;
export const DEFAULT_MINUTES = 40;
/**
 * Official JLPT time per level, in minutes: the written block (言語知識・読解) and the listening block (聴解).
 * N3–N5 print the written block as two booklets (e.g. N3: 30 + 70); they are added here.
 */
export const LEVEL_MINUTES: Record<string, { written: number; listening: number }> = {
  N1: { written: 110, listening: 60 },
  N2: { written: 105, listening: 50 },
  N3: { written: 100, listening: 40 },
  N4: { written: 80, listening: 35 },
  N5: { written: 60, listening: 30 },
};

/** The level's timing; a lesson of no known level is timed as N2. */
export function levelMinutes(level?: string): { written: number; listening: number } {
  return LEVEL_MINUTES[(level ?? "").toUpperCase()] ?? LEVEL_MINUTES.N2!;
}

/** Share of the written time a question of each part takes: a reading question takes about three times a vocabulary one. */
const PART_WEIGHT = { vocab: 1, grammar: 1.5, reading: 3 } as const;
const TYPICAL_COUNTS = { vocab: 30, grammar: 21, reading: 20 };

/**
 * Minutes suggested when a part is picked on the setup screen: the whole written block or the
 * listening block take the level's official time, a single written part takes its share of the
 * written block (by how many questions it has and how long each usually takes), rounded to 5.
 */
export function suggestedMinutes(
  level: string | undefined,
  scope: ExamScope,
  counts: Partial<Record<"vocab" | "grammar" | "reading", number>> = TYPICAL_COUNTS,
): number {
  const { written, listening } = levelMinutes(level);
  if (scope === "listening") return listening;
  if (scope === "all") return written;
  if (scope === "full") return written + listening;
  if (scope === "language") return DEFAULT_MINUTES;
  const weight = (p: keyof typeof PART_WEIGHT) => (counts[p] ?? TYPICAL_COUNTS[p]) * PART_WEIGHT[p];
  const total = weight("vocab") + weight("grammar") + weight("reading");
  const share = total > 0 ? weight(scope) / total : 1 / 3;
  return Math.min(MAX_MINUTES, Math.max(MIN_MINUTES, Math.round((written * share) / 5) * 5));
}

export type ExamSession = {
  lessonId: string;
  scope: ExamScope;
  minutes: number;
  startedAt: number;
  endsAt: number;
  /** Written part: item id → choice. Listening: question id → choice. */
  answers: Record<string, string>;
  flagged: Record<string, true>;
  /** Listening: whether a question's audio may be played again (off, as in the real exam). */
  allowReplay?: boolean;
  /** Listening: units whose audio has already started, so reopening one does not play it again. */
  played?: Record<string, true>;
  /** The question on screen (item id, or listening unit id), so a reload comes back to it. */
  cursor?: string;
  /** Full exam only: the written part comes first, then the listening part; `endsAt` is the end of the part on screen. */
  phase?: "written" | "listening";
  writtenMinutes?: number;
  listeningMinutes?: number;
  submittedAt?: number;
  result?: ExamResult;
};

/** Whole minutes within the allowed range, or null when the text is not a usable number. */
export function parseMinutes(text: string): number | null {
  const t = text.trim();
  if (!/^\d{1,3}$/.test(t)) return null;
  const n = Number(t);
  return n >= MIN_MINUTES && n <= MAX_MINUTES ? n : null;
}

/** 5:07, or 1:05:07 from one hour up. Never negative. */
export function formatClock(ms: number): string {
  const total = Math.max(0, Math.ceil(ms / 1000));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  const pad = (n: number) => String(n).padStart(2, "0");
  return h > 0 ? `${h}:${pad(m)}:${pad(s)}` : `${m}:${pad(s)}`;
}

type Store = Record<string, ExamSession>;

function read(): Store {
  try {
    const raw = localStorage.getItem(PAPER_EXAM_KEY);
    return raw ? (JSON.parse(raw) as Store) : {};
  } catch {
    return {};
  }
}

function write(store: Store): void {
  try {
    localStorage.setItem(PAPER_EXAM_KEY, JSON.stringify(store));
  } catch {
    /* storage full or blocked: the sitting just won't survive a reload */
  }
}

export function getExam(lessonId: string): ExamSession | null {
  return read()[lessonId] ?? null;
}

export function startExam(
  lessonId: string,
  scope: ExamScope,
  minutes: number,
  now = Date.now(),
  opts: { allowReplay?: boolean } = {},
): ExamSession {
  const session: ExamSession = {
    lessonId,
    scope,
    minutes,
    startedAt: now,
    endsAt: now + minutes * 60_000,
    answers: {},
    flagged: {},
    ...(scope === "listening" ? { allowReplay: opts.allowReplay === true, played: {} } : {}),
  };
  const store = read();
  store[lessonId] = session;
  write(store);
  rememberMinutes(minutes);
  return session;
}

/**
 * Starts the full exam: the written part with the level's official time, then (see advanceToListening)
 * the listening part with its own. The time is fixed by the level, so it is not a choice.
 */
export function startFullExam(
  lessonId: string,
  level: string | undefined,
  now = Date.now(),
  opts: { allowReplay?: boolean } = {},
): ExamSession {
  const { written, listening } = levelMinutes(level);
  const session: ExamSession = {
    lessonId,
    scope: "full",
    minutes: written + listening,
    startedAt: now,
    endsAt: now + written * 60_000,
    answers: {},
    flagged: {},
    allowReplay: opts.allowReplay === true,
    played: {},
    phase: "written",
    writtenMinutes: written,
    listeningMinutes: listening,
  };
  const store = read();
  store[lessonId] = session;
  write(store);
  return session;
}

/** Hands in the written part of a full exam and starts the listening clock. Written answers are kept for the final grading. */
export function advanceToListening(lessonId: string, now = Date.now()): ExamSession | null {
  return update(lessonId, (s) => {
    if (s.scope !== "full" || s.phase === "listening") return;
    s.phase = "listening";
    s.endsAt = now + (s.listeningMinutes ?? levelMinutes().listening) * 60_000;
    delete s.cursor;
  });
}

function update(lessonId: string, fn: (s: ExamSession) => void): ExamSession | null {
  const store = read();
  const s = store[lessonId];
  if (!s) return null;
  fn(s);
  write(store);
  return s;
}

export function setExamAnswer(lessonId: string, itemId: string, choiceId: string): ExamSession | null {
  return update(lessonId, (s) => {
    s.answers[itemId] = choiceId;
  });
}

export function clearExamAnswer(lessonId: string, itemId: string): ExamSession | null {
  return update(lessonId, (s) => {
    delete s.answers[itemId];
  });
}

export function markExamPlayed(lessonId: string, unitId: string): ExamSession | null {
  return update(lessonId, (s) => {
    s.played = { ...(s.played ?? {}), [unitId]: true };
  });
}

/** Remembers the question on screen. Quiet: the screen already shows it, so nothing re-renders. */
export function setExamCursor(lessonId: string, cursor: string): void {
  update(lessonId, (s) => {
    s.cursor = cursor;
  });
}

export function toggleExamFlag(lessonId: string, itemId: string): ExamSession | null {
  return update(lessonId, (s) => {
    if (s.flagged[itemId]) delete s.flagged[itemId];
    else s.flagged[itemId] = true;
  });
}

export type ExamHistoryEntry = {
  lessonId: string;
  scope: ExamScope;
  minutes: number;
  startedAt: number;
  submittedAt: number;
  total: number;
  answered: number;
  correct: number;
  /** The JLPT-style scaled score, kept on the line so the list can show it even when the detail is gone. */
  score?: JlptScore;
  /** Every question with the pick and the right answer, so the sitting can be reviewed later. */
  result?: ExamResult;
};

export const sittingKey = (e: { lessonId: string; startedAt: number }) => `${e.lessonId}:${e.startedAt}`;

export function getExamHistory(): ExamHistoryEntry[] {
  try {
    const raw = localStorage.getItem(PAPER_EXAM_HISTORY_KEY);
    const list = raw ? (JSON.parse(raw) as ExamHistoryEntry[]) : [];
    return Array.isArray(list) ? list : [];
  } catch {
    return [];
  }
}

function token(): string | null {
  try {
    return localStorage.getItem("token");
  } catch {
    return null;
  }
}

function recordExamHistory(entry: ExamHistoryEntry): void {
  const list = getExamHistory().filter((e) => !(e.lessonId === entry.lessonId && e.startedAt === entry.startedAt));
  list.unshift(entry);
  const isUser = Boolean(token());
  // When not logged in (guest): keep up to DETAIL_LIMIT (30) with per-question results.
  // When logged in: no artificial limit on details or history; DB stores everything, and local cache keeps as much as fits.
  const kept = isUser
    ? list
    : list.slice(0, HISTORY_LIMIT).map((e, i) => (i < DETAIL_LIMIT || !e.result ? e : { ...e, result: undefined }));
  try {
    localStorage.setItem(PAPER_EXAM_HISTORY_KEY, JSON.stringify(kept));
  } catch {
    // Storage full: keep the score lines (and recent sittings' detail) rather than lose the sitting altogether.
    try {
      localStorage.setItem(
        PAPER_EXAM_HISTORY_KEY,
        JSON.stringify(kept.map((e, i) => (i < DETAIL_LIMIT || !e.result ? e : { ...e, result: undefined }))),
      );
    } catch {
      /* storage blocked: the sitting just won't appear in the history */
    }
  }
}

/** Sends one exam sitting to the account in DB; resolves false when offline or refused. */
export async function uploadExamHistory(entry: ExamHistoryEntry): Promise<boolean> {
  const t = token();
  if (!t) return true;
  try {
    const res = await fetch(apiUrl("/api/progress/exam-history"), {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${t}` },
      body: JSON.stringify(entry),
    });
    if (res.ok) void refreshMyScore(true);
    return res.ok;
  } catch {
    return false;
  }
}

export function finishExam(lessonId: string, result: ExamResult, now = Date.now()): ExamSession | null {
  const done = update(lessonId, (s) => {
    s.submittedAt = now;
    s.result = result;
  });
  if (done) {
    const entry: ExamHistoryEntry = {
      lessonId,
      scope: done.scope,
      minutes: done.minutes,
      startedAt: done.startedAt,
      submittedAt: now,
      total: result.total,
      answered: result.answered,
      correct: result.correct,
      ...(result.score ? { score: result.score } : {}),
      result,
    };
    recordExamHistory(entry);
    void uploadExamHistory(entry);
  }
  return done;
}

/**
 * Sync exam history from server for logged-in user.
 * The server returns history sorted from newest to oldest without limit.
 */
export async function syncExamHistoryFromServer(): Promise<ExamHistoryEntry[]> {
  const t = token();
  if (!t) return getExamHistory();

  try {
    const res = await fetch(apiUrl("/api/progress/exam-history"), {
      headers: { Authorization: `Bearer ${t}` },
    });
    if (res.ok) {
      const data = await res.json();
      if (Array.isArray(data.history)) {
        const serverList: ExamHistoryEntry[] = data.history;
        const local = getExamHistory();
        const serverKeys = new Set(serverList.map((h) => sittingKey(h)));
        const unuploaded = local.filter((h) => !serverKeys.has(sittingKey(h)));
        for (const item of unuploaded) {
          void uploadExamHistory(item);
        }
        const localByKey = new Map(local.map((h) => [sittingKey(h), h]));
        const mergedServer = serverList.map((serverItem) => {
          if (!serverItem.result) {
            const loc = localByKey.get(sittingKey(serverItem));
            if (loc?.result) {
              const enriched = { ...serverItem, result: loc.result };
              void uploadExamHistory(enriched);
              return enriched;
            }
          }
          return serverItem;
        });
        const merged = [...unuploaded, ...mergedServer].sort((a, b) => b.submittedAt - a.submittedAt);
        try {
          localStorage.setItem(PAPER_EXAM_HISTORY_KEY, JSON.stringify(merged));
        } catch {
          try {
            localStorage.setItem(
              PAPER_EXAM_HISTORY_KEY,
              JSON.stringify(merged.map((e, i) => (i < DETAIL_LIMIT || !e.result ? e : { ...e, result: undefined }))),
            );
          } catch {}
        }
        return merged;
      }
    }
  } catch {
    // fallback to local
  }
  return getExamHistory();
}

/** Keys (see sittingKey) of the submitted sittings whose result is still stored, so they can be opened. */
export function reviewableSittings(history: ExamHistoryEntry[] = getExamHistory()): Set<string> {
  const keys = new Set<string>();
  for (const h of history) if (h.result) keys.add(sittingKey(h));
  for (const s of Object.values(read())) if (s.submittedAt && s.result) keys.add(sittingKey(s));
  return keys;
}

/** A submitted sitting of a lesson, the current one or one kept in the history; null when its detail is gone. */
export function getExamSitting(lessonId: string, startedAt: number): ExamSession | null {
  const current = getExam(lessonId);
  if (current?.startedAt === startedAt && current.submittedAt && current.result) return current;
  const h = getExamHistory().find((e) => e.lessonId === lessonId && e.startedAt === startedAt);
  if (!h?.result) return null;
  return {
    lessonId,
    scope: h.scope,
    minutes: h.minutes,
    startedAt,
    endsAt: startedAt + h.minutes * 60_000,
    answers: {},
    flagged: {},
    submittedAt: h.submittedAt,
    result: h.result,
  };
}

/** Every lesson's current sitting (running or just submitted). */
export function listExams(): ExamSession[] {
  return Object.values(read());
}

/** Sittings not yet submitted (even if the clock ran out: opening one submits it), the one that ends soonest first. */
export function listRunningExams(): ExamSession[] {
  return listExams()
    .filter((s) => !s.submittedAt)
    .sort((a, b) => a.endsAt - b.endsAt);
}

export function clearExam(lessonId: string): void {
  const store = read();
  delete store[lessonId];
  write(store);
}

export function rememberMinutes(minutes: number): void {
  try {
    localStorage.setItem(LAST_MINUTES_KEY, String(minutes));
  } catch {
    /* ignore */
  }
}

export function lastMinutes(): number {
  try {
    return parseMinutes(localStorage.getItem(LAST_MINUTES_KEY) ?? "") ?? DEFAULT_MINUTES;
  } catch {
    return DEFAULT_MINUTES;
  }
}
