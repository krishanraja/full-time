import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { HapticButton } from "@/components/HapticButton";
import { track } from "@/lib/analytics";
import { getClubTable } from "@/lib/api/call.functions";
import { getPremierLeagueClubs } from "@/lib/api/feed.functions";
import { CallAudio, SilentRecording, TURN_SECONDS } from "@/lib/call/audio";
import { CLIPS, type ClipName, type Line, type Word } from "@/lib/call/clips";
import { callGrounds, drawFrame, FILM, shoot, type Frame } from "@/lib/call/film";
import { hostSays } from "@/lib/call/host-check";
import { forgetCall, keepCall, readCall, type SavedCall } from "@/lib/call/saved-call";
import { useTeamFollows } from "@/lib/follow-store";
import { playerStore } from "@/lib/player-store";
import { cn } from "@/lib/utils";
import { CallBoard, type BoardSide } from "./CallBoard";

/** You're on: the football phone-in where everyone gets on.
 *
 *  Ruling (Krish, 2026-12-28): "get this feature live in a separate tab on the
 *  fulltime app". A fan talks for fifteen seconds and puts three mates' names
 *  on it. It leaves as a video with three empty sides. When a mate answers,
 *  the host says what it checked, and not before.
 *
 *  Every recording, name and opinion stays on this device. The one request a
 *  call makes is for a club's line of the league table. */

type Step =
  // Sam's call, the one everybody can answer.
  | "intro"
  | "sam"
  | "ready"
  | "count"
  | "talk"
  | "review"
  | "reply"
  | "end"
  // The fan's own call.
  | "say"
  | "names"
  | "words"
  | "film"
  | "send"
  | "wait"
  | "who"
  | "answer"
  | "answer-words"
  | "result"
  | "done";

type Caption = { who: Line["who"]; words: ReadonlyArray<Word>; said: number };
type Draft = {
  me: string;
  names: [string, string, string];
  club: { id: string; name: string } | null;
  words: string;
};

const EMPTY: Draft = { me: "", names: ["", "", ""], club: null, words: "" };
const DEMO_CLUB = "Man Utd";
const [SAM, OTHER] = callGrounds(DEMO_CLUB);
const HOST = "The host, an AI";
const MIC_HELP =
  "Full Time can’t use your microphone. Allow it in your browser’s settings, then try again.";

/** The person moved on, so there is nothing to tell them. */
const moved = (error: unknown) => error instanceof DOMException && error.name === "AbortError";

const ease = (x: number) => (x <= 0 ? 0 : x >= 1 ? 1 : x * x * (3 - 2 * x));
const list = (names: readonly string[], join: "and" | "or") =>
  names.length < 2 ? (names[0] ?? "") : `${names.slice(0, -1).join(", ")} ${join} ${names.at(-1)}`;

function Panel({
  label,
  line,
  talking,
  captioned,
  note,
  children,
}: {
  label: string;
  line: string;
  talking?: boolean;
  /** The line is a caption of a voice that can be heard. */
  captioned?: boolean;
  note?: string | null;
  children?: ReactNode;
}) {
  return (
    <section className="call-panel" aria-label="The call">
      <span className={cn("call-seal", talking && "is-talking")} aria-hidden>
        <img src="/icon-192.png" width={192} height={192} alt="" draggable={false} />
      </span>
      <div className="call-panel-body">
        <p className="call-label">{label}</p>
        <p className="call-line" aria-live={captioned ? "off" : "polite"}>
          {line}
        </p>
        {children}
        {note && (
          <p role="status" className="call-note">
            {note}
          </p>
        )}
      </div>
    </section>
  );
}

function Press({
  quiet,
  className,
  ...rest
}: Parameters<typeof HapticButton>[0] & { quiet?: boolean }) {
  return (
    <HapticButton
      type="button"
      className={cn("call-press", quiet && "is-quiet", className)}
      {...rest}
    />
  );
}

function VoiceNote({ onFile, label }: { onFile: (file: File) => void; label: string }) {
  return (
    <label className="call-press is-quiet call-file tap">
      {label}
      <input
        type="file"
        accept="audio/*,.ogg,.opus,.m4a,.mp3,.wav,.aac"
        onChange={(event) => {
          const file = event.target.files?.[0];
          // The same file can be chosen again after a mistake.
          event.target.value = "";
          if (file) onFile(file);
        }}
      />
    </label>
  );
}

export function CallScreen() {
  const [step, setStep] = useState<Step>("intro");
  const [caption, setCaption] = useState<Caption | null>(null);
  const [heard, setHeard] = useState<Partial<Record<"Sam" | "Priya", Caption>>>({});
  const [filling, setFilling] = useState<number | null>(null);
  const [counting, setCounting] = useState<number | null>(null);
  const [answeredBy, setAnsweredBy] = useState<"You" | "Priya" | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [draft, setDraft] = useState<Draft>(EMPTY);
  const [mate, setMate] = useState<{ name: string; words: string }>({ name: "", words: "" });
  const [hasVoice, setHasVoice] = useState(false);
  const [film, setFilm] = useState<File | null>(null);
  const [verdict, setVerdict] = useState<string[]>([]);
  const [kept, setKept] = useState(true);

  const audioRef = useRef<CallAudio | null>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const stage = useRef<HTMLDivElement>(null);
  /** The fan's voice in Sam's call, in their own call, and their mate's. */
  const voices = useRef<{ demo?: AudioBuffer; mine?: AudioBuffer; mate?: AudioBuffer }>({});
  const voiceFile = useRef<Blob | null>(null);
  const stopTalking = useRef<(() => void) | null>(null);

  const follows = useTeamFollows();
  const fetchClubs = useServerFn(getPremierLeagueClubs);
  const fetchTable = useServerFn(getClubTable);
  const clubs = useQuery({
    queryKey: ["premier-league-clubs"],
    queryFn: () => fetchClubs({ signal: AbortSignal.timeout(7_000) }),
    retry: false,
    networkMode: "always",
    staleTime: 5 * 60_000,
    enabled: step === "words" || step === "names",
  });

  /** Every press that makes a sound comes through here: a browser allows sound
   *  from then on, the show stops, and whatever was playing gives way. */
  const take = useCallback(() => {
    const audio = (audioRef.current ??= new CallAudio());
    audio.open();
    playerStore.pause();
    setNote(null);
    setCaption(null);
    setFilling(null);
    setCounting(null);
    return { audio, turn: audio.stop() };
  }, []);

  useEffect(() => {
    let gone = false;
    void readCall().then((call) => {
      if (gone || !call) return;
      voiceFile.current = call.voice;
      setDraft({ me: call.me, names: call.names, club: call.club, words: call.words });
      setHasVoice(true);
      // Somebody already listening to Sam is left alone.
      setStep((now) => (now === "intro" ? "wait" : now));
    });
    // Never listen while the page is out of sight. A recording keeps what it
    // has; a countdown is called off.
    const hidden = () => {
      if (!document.hidden) return;
      if (stopTalking.current) stopTalking.current();
      else if (audioRef.current?.listening) audioRef.current.stop();
    };
    document.addEventListener("visibilitychange", hidden);
    // Starting the show again from the bar below ends the call.
    const unsubscribe = playerStore.subscribe(() => {
      if (playerStore.get().isPlaying) audioRef.current?.stop();
    });
    return () => {
      gone = true;
      document.removeEventListener("visibilitychange", hidden);
      unsubscribe();
      audioRef.current?.close();
      audioRef.current = null;
    };
  }, []);

  // A press removes its own button. Keep a keyboard or a screen reader in the call.
  const first = useRef(true);
  useEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    }
    if (document.activeElement === document.body) stage.current?.focus({ preventScroll: true });
  }, [step]);

  /** Follows a clip's words, and re-renders only when one lands. */
  const follow = useCallback((lines: readonly Line[]) => {
    let last = "";
    return (seconds: number) => {
      const line = lines.find((item) => seconds >= item.at - 0.05 && seconds < item.to + 0.35);
      if (!line) return;
      let part = 0;
      line.parts.forEach((words, index) => {
        if (seconds >= words[0]![0] - 0.05) part = index;
      });
      const words = line.who === "host" ? line.parts[part]! : line.parts.flat();
      const said = words.filter(([at]) => seconds >= at).length;
      const key = `${line.at}:${part}:${said}`;
      if (key === last) return;
      last = key;
      const next = { who: line.who, words, said };
      setCaption(next);
      if (line.who !== "host") setHeard((before) => ({ ...before, [line.who]: next }));
    };
  }, []);

  /** Plays one recorded clip. False when something else took over, or when it
   *  would not load, in which case the page says so. */
  const say = async (audio: CallAudio, name: ClipName) => {
    const turn = audio.turn;
    let sound: AudioBuffer;
    try {
      sound = await audio.clip(name);
    } catch {
      if (turn === audio.turn) {
        setNote("The recording didn’t load. Check your connection and try again.");
        setStep((now) => (now === "sam" ? "intro" : "ready"));
      }
      return false;
    }
    return turn === audio.turn && audio.play(sound, { tick: follow(CLIPS[name].lines) });
  };

  /* ---- Sam's call ---- */

  const hearSam = async () => {
    const { audio } = take();
    setHeard({});
    setAnsweredBy(null);
    setStep("sam");
    track("call_sample_played");
    if (await say(audio, "open")) setStep("ready");
  };

  const skipToReady = () => {
    take();
    setStep("ready");
  };

  const letPriya = async () => {
    const { audio } = take();
    setHeard(({ Sam }) => ({ Sam }));
    setAnsweredBy("Priya");
    setStep("reply");
    if ((await say(audio, "priya")) && (await say(audio, "result"))) setStep("end");
  };

  const answerSam = async () => {
    const { audio, turn } = take();
    setAnsweredBy(null);
    /** Back to the choice, unless the person has already gone elsewhere. */
    const giveUp = (why?: string) => {
      setFilling(null);
      setCounting(null);
      setStep((now) => (now === "count" || now === "talk" ? "ready" : now));
      if (why && turn === audio.turn) setNote(why);
    };
    try {
      await audio.openMic();
    } catch (error) {
      return giveUp(moved(error) ? undefined : MIC_HELP);
    }
    setStep("count");
    let countdown: AudioBuffer;
    try {
      countdown = await audio.clip("countdown");
    } catch {
      if (turn !== audio.turn) return giveUp();
      audio.stop();
      setNote("The countdown didn’t load. Check your connection and try again.");
      return giveUp();
    }
    // Cancelling or leaving while that loaded has already turned the microphone off.
    if (turn !== audio.turn) return giveUp();
    const beats = CLIPS.countdown.lines[0]!.parts.flat();
    const ran = await audio.play(countdown, {
      tick: (seconds) => {
        const said = beats.filter(([at]) => seconds >= at).length;
        setCounting(said >= 4 ? 0 : 3 - Math.max(0, said - 1));
      },
    });
    if (!ran) return giveUp();
    setCounting(null);
    setStep("talk");
    let sound: Blob | null;
    try {
      const recording = audio.record(setFilling);
      stopTalking.current = recording.stop;
      sound = await recording.done;
    } catch {
      return giveUp("This browser wouldn’t record. Try again, or let Priya answer.");
    } finally {
      stopTalking.current = null;
    }
    if (turn !== audio.turn) return giveUp();
    if (!sound) return giveUp("Nothing came through that time. Try again.");
    setFilling(null);
    try {
      const heard = await audio.voice(sound);
      if (turn !== audio.turn) return giveUp();
      voices.current.demo = heard;
      setAnsweredBy("You");
      setStep("review");
    } catch {
      giveUp("Nothing came through that time. Try again.");
    }
  };

  const sendAnswer = async () => {
    const mine = voices.current.demo;
    if (!mine) return;
    const { audio } = take();
    setStep("reply");
    if ((await audio.play(mine, { voice: true })) && (await say(audio, "result"))) setStep("end");
  };

  const hearDemo = async () => {
    const mine = voices.current.demo;
    if (mine) await take().audio.play(mine, { voice: true });
  };

  /* ---- The fan's own call ---- */

  const startOwn = () => {
    take();
    setStep(hasVoice && draft.club ? "wait" : "say");
  };

  const keepVoice = async (audio: CallAudio, sound: Blob, whose: "mine" | "mate") => {
    const turn = audio.turn;
    let heard: AudioBuffer;
    try {
      heard = await audio.voice(sound);
    } catch (error) {
      if (turn === audio.turn)
        setNote(
          error instanceof SilentRecording
            ? "Nothing came through that time. Try again."
            : "This phone can’t read that file. Play it out loud and record it here instead.",
        );
      return;
    }
    // Going back meanwhile must not file this voice under another name.
    if (turn !== audio.turn) return;
    voices.current[whose] = heard;
    if (whose === "mate") return setStep("answer-words");
    voiceFile.current = sound;
    setHasVoice(true);
    setFilm(null);
    setStep("say");
  };

  const talk = async (whose: "mine" | "mate") => {
    if (stopTalking.current) return stopTalking.current();
    const { audio, turn } = take();
    try {
      await audio.openMic();
    } catch (error) {
      if (!moved(error)) setNote(`${MIC_HELP} You can use a voice note instead.`);
      return;
    }
    setFilling(0);
    let sound: Blob | null = null;
    try {
      const recording = audio.record(setFilling);
      stopTalking.current = recording.stop;
      sound = await recording.done;
    } catch {
      setNote("This browser wouldn’t record. Use a voice note instead.");
    } finally {
      stopTalking.current = null;
      setFilling(null);
    }
    if (sound && turn === audio.turn) await keepVoice(audio, sound, whose);
  };

  const addFile = (file: File, whose: "mine" | "mate") => {
    const { audio } = take();
    void keepVoice(audio, file, whose);
  };

  const hear = async (whose: "mine" | "mate") => {
    const { audio } = take();
    const sound = voices.current[whose];
    if (sound) await audio.play(sound, { voice: true });
  };

  const mine = async (audio: CallAudio) =>
    (voices.current.mine ??= await audio.voice(voiceFile.current!));

  const people = {
    me: draft.me.trim() || "You",
    names: draft.names.map((name) => name.trim()) as Draft["names"],
  };
  const club = draft.club?.name ?? DEMO_CLUB;
  const [myGround, mateGround] = callGrounds(club);

  const paint = (frame: Frame) => {
    if (canvas.current) drawFrame(canvas.current, frame);
  };
  const hold = async (audio: CallAudio, seconds: number, tick: (at: number) => void) => {
    const turn = audio.turn;
    const from = performance.now();
    for (;;) {
      if (turn !== audio.turn) return false;
      const at = (performance.now() - from) / 1_000;
      tick(at);
      if (at >= seconds) return true;
      await new Promise((resolve) => setTimeout(resolve, 33));
    }
  };
  /** The host's recorded words, set on the film as they are said. */
  const hostFrame = (name: ClipName, sides: (seconds: number) => Frame["sides"]) => {
    const parts = CLIPS[name].lines.flatMap((line) => line.parts);
    return (seconds: number) => {
      const part =
        [...parts].reverse().find((words) => seconds >= words[0]![0] - 0.05) ?? parts[0]!;
      const line = part.filter(([at]) => seconds >= at).map(([, word]) => word);
      paint({ seconds, sides: sides(seconds), label: HOST, line: line.join(" "), host: true });
    };
  };

  const makeFilm = async () => {
    const { audio, turn } = take();
    setFilm(null);
    setStep("film");
    const open = (share: number, words?: string): Frame["sides"] => [
      { name: people.me, ground: myGround, share, words },
      ...people.names.map((name) => ({ name, ground: null, share: (1 - share) / 3 })),
    ];
    try {
      const [voice, host] = await Promise.all([mine(audio), audio.clip("your-side")]);
      if (turn !== audio.turn || !canvas.current) return;
      const { finished, file } = await shoot(
        canvas.current,
        audio.open(),
        async (sound) =>
          (await audio.play(voice, {
            voice: true,
            film: sound,
            tick: (seconds) =>
              paint({
                seconds,
                sides: open(0.4 + 0.36 * ease(seconds * 2.2), draft.words.trim()),
                label: `${people.me} is talking`,
                line: "",
              }),
          })) &&
          (await audio.play(host, {
            film: sound,
            tick: hostFrame("your-side", (seconds) => open(0.76 - 0.4 * ease(seconds * 1.6))),
          })) &&
          (await hold(audio, 1.6, (seconds) =>
            paint({
              seconds,
              sides: open(0.36),
              label: HOST,
              line: "You’re on.",
              host: true,
              big: true,
            }),
          )),
      );
      if (!finished) return;
      setFilm(file);
      const call: SavedCall = {
        version: 1,
        madeAt: Date.now(),
        me: people.me,
        names: people.names,
        club: draft.club!,
        words: draft.words.trim(),
        voice: voiceFile.current!,
        sent: false,
      };
      setKept(await keepCall(call));
      track("call_made", { video: file?.type ?? "none" });
      setStep("send");
    } catch {
      if (turn !== audio.turn) return;
      setNote("That didn’t work. Check your connection and try again.");
      setStep("words");
    }
  };

  /** The phone's own share sheet, or a download where there is none. */
  const pass = async (event: "call_sent" | "call_result_sent") => {
    if (!film) return false;
    const files = [film];
    try {
      if (navigator.canShare?.({ files })) await navigator.share({ files });
      else {
        const link = document.createElement("a");
        link.href = URL.createObjectURL(film);
        link.download = film.name;
        link.click();
        setTimeout(() => URL.revokeObjectURL(link.href), 60_000);
        setNote("Saved to your downloads. Send it to them from there.");
      }
    } catch (error) {
      if (!(error instanceof DOMException && error.name === "AbortError"))
        setNote("Your phone wouldn’t share it. Try again.");
      return false;
    }
    track(event);
    return true;
  };

  const sendCall = async () => {
    if (await pass("call_sent")) setStep("wait");
  };

  const openResult = async () => {
    const { audio, turn } = take();
    setFilm(null);
    setStep("result");
    try {
      const [{ table }, me, them, host] = await Promise.all([
        // Without a table the host says that it cannot check.
        fetchTable({
          data: { teamId: draft.club!.id },
          signal: AbortSignal.timeout(6_000),
        }).catch(() => ({ table: null })),
        mine(audio),
        Promise.resolve(voices.current.mate!),
        audio.clip("both-sides"),
      ]);
      if (turn !== audio.turn || !canvas.current) return;
      const lines = hostSays(
        draft.club!.name,
        table,
        { name: people.me, words: draft.words },
        { name: mate.name, words: mate.words },
      );
      setVerdict(lines);
      const two = (share: number, said: "me" | "mate" | null): Frame["sides"] => [
        {
          name: people.me,
          ground: myGround,
          share,
          words: said === "me" ? draft.words.trim() : undefined,
        },
        {
          name: mate.name,
          ground: mateGround,
          share: 1 - share,
          words: said === "mate" ? mate.words.trim() : undefined,
        },
      ];
      const { finished, file } = await shoot(
        canvas.current,
        audio.open(),
        async (sound) =>
          (await audio.play(me, {
            voice: true,
            film: sound,
            tick: (seconds) =>
              paint({
                seconds,
                sides: two(0.5 + 0.26 * ease(seconds * 2.2), "me"),
                label: `${people.me} is talking`,
                line: "",
              }),
          })) &&
          (await audio.play(them, {
            voice: true,
            film: sound,
            tick: (seconds) =>
              paint({
                seconds,
                sides: two(0.76 - 0.52 * ease(seconds * 2.2), "mate"),
                label: `${mate.name} is talking`,
                line: "",
              }),
          })) &&
          (await audio.play(host, {
            film: sound,
            tick: hostFrame("both-sides", (seconds) =>
              two(0.24 + 0.26 * ease(seconds * 1.6), null),
            ),
          })) &&
          (await lines.reduce<Promise<boolean>>(
            async (before, line) =>
              (await before) &&
              hold(audio, Math.max(2.6, line.length / 15), (seconds) =>
                paint({ seconds, sides: two(0.5, null), label: HOST, line, host: true }),
              ),
            Promise.resolve(true),
          )),
      );
      if (!finished) return;
      setFilm(file);
      track("call_result_opened", { checked: Boolean(table) });
      setStep("done");
    } catch {
      if (turn !== audio.turn) return;
      setNote("That didn’t work. Check your connection and try again.");
      setStep("answer-words");
    }
  };

  const remove = async () => {
    take();
    const gone = await forgetCall();
    voices.current = {};
    voiceFile.current = null;
    setHasVoice(false);
    setDraft(({ me, club: chosen }) => ({ ...EMPTY, me, club: chosen }));
    setMate({ name: "", words: "" });
    setVerdict([]);
    setFilm(null);
    setStep("say");
    if (!gone)
      setNote("This browser wouldn’t delete the saved copy. Clear this site’s data to remove it.");
  };

  /* ---- What is on the screen ---- */

  const inSam = ["intro", "sam", "ready", "count", "talk", "review", "reply", "end"].includes(step);
  const filming = step === "film" || step === "send" || step === "result" || step === "done";
  const talking = caption && caption.who !== "host" ? caption.who : null;

  let sides: BoardSide[];
  let wide: number | undefined;
  if (inSam) {
    const right = answeredBy ?? "You";
    sides = [
      { name: "Sam", ground: SAM, full: true, ...heard.Sam },
      {
        name: right,
        ground: OTHER,
        full: answeredBy !== null,
        filling: step === "talk" ? (filling ?? 0) : undefined,
        ...(answeredBy === "Priya" ? heard.Priya : undefined),
      },
    ];
    if (talking === "Sam") wide = 0;
    else if (talking === "Priya" || step === "talk" || step === "count" || step === "review")
      wide = 1;
    else if (step === "reply" && !caption) wide = 1;
  } else if (step === "answer" || step === "answer-words") {
    sides = [
      { name: people.me, ground: myGround, full: true },
      {
        name: mate.name,
        ground: mateGround,
        full: step === "answer-words",
        filling: filling ?? undefined,
      },
    ];
    wide = 1;
  } else {
    sides = [
      {
        name: people.me,
        ground: myGround,
        full: hasVoice && filling === null,
        filling: filling ?? undefined,
      },
      ...draft.names.map((name, index) => ({
        name: name.trim() || ["First mate", "Second mate", "Third mate"][index]!,
        ground: mateGround,
        full: false,
      })),
    ];
  }

  const hostWords =
    caption?.who === "host"
      ? caption.words
          .slice(0, caption.said)
          .map(([, word]) => word)
          .join(" ")
      : "";
  const named = people.names.every(Boolean) && Boolean(draft.me.trim());
  const clubList = clubs.data?.clubs ?? [];
  const followed = new Set(follows.data?.ids);

  let label = HOST;
  let line = hostWords;
  let controls: ReactNode = null;
  switch (step) {
    case "intro":
      label = "Old Trafford, 27 December";
      line = "Man Utd 2, Nott’m Forest 0. Sam has something to say to you.";
      controls = (
        <div className="call-controls">
          <Press onClick={() => void hearSam()}>Hear Sam</Press>
          <Press quiet onClick={startOwn}>
            Start your own
          </Press>
        </div>
      );
      break;
    case "sam":
    case "reply":
      if (talking) label = `${talking} is talking`;
      else if (!caption) {
        label = step === "sam" ? "Connecting" : "You’re on";
        line = "";
      }
      controls = (
        <div className="call-controls">
          <Press quiet onClick={skipToReady}>
            {step === "sam" ? "Skip" : "Stop"}
          </Press>
        </div>
      );
      break;
    case "ready":
      label = "The result is shut";
      line = "Sam doesn’t know what the host found. You hear it when somebody answers him.";
      controls = (
        <div className="call-controls">
          <Press onClick={() => void answerSam()}>Answer Sam</Press>
          <Press quiet onClick={() => void letPriya()}>
            Let Priya answer
          </Press>
        </div>
      );
      break;
    case "count":
      label = "The microphone is on";
      line = counting === 0 ? "You’re on." : "Get ready.";
      controls = (
        <div className="call-controls">
          <Press quiet onClick={skipToReady}>
            Cancel
          </Press>
        </div>
      );
      break;
    case "talk":
      label = "The microphone is on";
      line = `You’re on. You’ve got ${TURN_SECONDS} seconds.`;
      controls = (
        <div className="call-controls">
          <Press onClick={() => stopTalking.current?.()}>Done</Press>
        </div>
      );
      break;
    case "review":
      label = "Only you can hear this";
      line = "Happy with that?";
      controls = (
        <div className="call-controls">
          <Press onClick={() => void sendAnswer()}>That’s my answer</Press>
          <Press quiet onClick={() => void hearDemo()}>
            Listen
          </Press>
          <Press quiet onClick={() => void answerSam()}>
            Again
          </Press>
        </div>
      );
      break;
    case "end":
      label = "The result is open";
      line = "Both sides are in. Now start one with your own mates.";
      controls = (
        <div className="call-controls">
          <Press onClick={startOwn}>Start your own</Press>
          <Press quiet onClick={() => void hearSam()}>
            Hear Sam again
          </Press>
        </div>
      );
      break;
    case "say":
      label = filling !== null ? "The microphone is on" : "Your call";
      line =
        filling !== null
          ? `You’re on. You’ve got ${TURN_SECONDS} seconds.`
          : hasVoice
            ? "Happy with that?"
            : "Say what you think about your club, in 15 seconds.";
      controls =
        filling !== null ? (
          <div className="call-controls">
            <Press onClick={() => stopTalking.current?.()}>Done</Press>
          </div>
        ) : hasVoice ? (
          <div className="call-controls">
            <Press
              onClick={() => {
                take();
                setStep("names");
              }}
            >
              Next
            </Press>
            <Press quiet onClick={() => void hear("mine")}>
              Listen
            </Press>
            <Press quiet onClick={() => void talk("mine")}>
              Again
            </Press>
            <VoiceNote label="Use a voice note" onFile={(file) => addFile(file, "mine")} />
          </div>
        ) : (
          <div className="call-controls">
            <Press onClick={() => void talk("mine")}>Record</Press>
            <VoiceNote label="Use a voice note" onFile={(file) => addFile(file, "mine")} />
          </div>
        );
      break;
    case "names":
      label = "Your call";
      line = "Put three mates’ names on it.";
      controls = (
        <form
          onSubmit={(event) => {
            event.preventDefault();
            if (named) setStep("words");
          }}
        >
          <div className="call-fields">
            <input
              aria-label="Your first name"
              placeholder="Your first name"
              autoComplete="given-name"
              maxLength={12}
              value={draft.me}
              onChange={(event) => setDraft({ ...draft, me: event.target.value })}
            />
            {draft.names.map((name, index) => (
              <input
                key={index}
                aria-label={`${["First", "Second", "Third"][index]} mate`}
                placeholder={`${["First", "Second", "Third"][index]} mate`}
                autoComplete="off"
                maxLength={12}
                value={name}
                onChange={(event) => {
                  const names = [...draft.names] as Draft["names"];
                  names[index] = event.target.value;
                  setDraft({ ...draft, names });
                }}
              />
            ))}
          </div>
          <div className="call-controls">
            <Press type="submit" disabled={!named}>
              Next
            </Press>
            <Press quiet onClick={() => setStep("say")}>
              Back
            </Press>
          </div>
        </form>
      );
      break;
    case "words":
      label = "Your call";
      line = "What did you say, in a few words?";
      controls = (
        <form
          onSubmit={(event) => {
            event.preventDefault();
            if (draft.club) void makeFilm();
          }}
        >
          <div className="call-fields is-stacked">
            <input
              aria-label="What you said, in a few words"
              placeholder="We’re staying up"
              autoComplete="off"
              maxLength={90}
              value={draft.words}
              onChange={(event) => setDraft({ ...draft, words: event.target.value })}
            />
            {clubs.isError ? (
              <button
                type="button"
                className="textlink min-h-11"
                onClick={() => void clubs.refetch()}
              >
                The clubs didn’t load. Try again
              </button>
            ) : (
              <select
                aria-label="Your club"
                value={draft.club?.id ?? ""}
                disabled={!clubList.length}
                onChange={(event) => {
                  const chosen = clubList.find((item) => item.id === event.target.value);
                  setDraft({
                    ...draft,
                    club: chosen ? { id: chosen.id, name: chosen.name } : null,
                  });
                }}
              >
                <option value="">{clubList.length ? "Choose your club" : "Loading clubs"}</option>
                {[...clubList]
                  // The clubs this fan follows come first.
                  .sort(
                    (a, b) =>
                      Number(followed.has(`team:${b.id}`)) - Number(followed.has(`team:${a.id}`)),
                  )
                  .map((item) => (
                    <option key={item.id} value={item.id}>
                      {item.name}
                    </option>
                  ))}
              </select>
            )}
          </div>
          <div className="call-controls">
            <Press type="submit" disabled={!draft.club}>
              Make the call
            </Press>
            <Press quiet onClick={() => setStep("names")}>
              Back
            </Press>
          </div>
        </form>
      );
      break;
    case "film":
    case "result":
      label = step === "film" ? "This is what your mates get" : "Opening the result";
      line = "Making the video while it plays.";
      controls = (
        <div className="call-controls">
          <Press
            quiet
            onClick={() => {
              take();
              setStep(step === "film" ? "words" : "answer-words");
            }}
          >
            Stop
          </Press>
        </div>
      );
      break;
    case "send":
      label = "It’s ready";
      line = film
        ? `Send it to ${list(people.names, "and")}, or to the group.`
        : "This browser can’t make the video. Open Full Time in Chrome or Safari and try again.";
      controls = (
        <div className="call-controls">
          {film && <Press onClick={() => void sendCall()}>Send it</Press>}
          <Press quiet onClick={() => void makeFilm()}>
            Play again
          </Press>
          <Press quiet onClick={() => setStep("wait")}>
            {film ? "Later" : "Done"}
          </Press>
        </div>
      );
      break;
    case "wait":
      label = "The result is shut";
      line = `It opens when ${list(people.names, "or")} answers. When a voice note comes back, add it here.`;
      controls = (
        <>
          <div className="call-controls">
            <Press
              onClick={() => {
                take();
                setStep("who");
              }}
            >
              Somebody answered
            </Press>
            <Press quiet onClick={() => void makeFilm()}>
              Send again
            </Press>
          </div>
          <div className="call-links">
            <button type="button" className="textlink" onClick={() => void remove()}>
              Delete this call
            </button>
            <button
              type="button"
              className="textlink"
              onClick={() => {
                take();
                setHeard({});
                setAnsweredBy(null);
                setStep("intro");
              }}
            >
              Hear Sam
            </button>
          </div>
        </>
      );
      break;
    case "who":
      label = "The result is shut";
      line = "Who answered?";
      controls = (
        <div className="call-controls">
          {people.names.map((name, index) => (
            <Press
              key={index}
              onClick={() => {
                setMate({ name, words: "" });
                setStep("answer");
              }}
            >
              {name}
            </Press>
          ))}
          <Press quiet onClick={() => setStep("wait")}>
            Back
          </Press>
        </div>
      );
      break;
    case "answer":
      label = filling !== null ? "The microphone is on" : `${mate.name}’s side`;
      line =
        filling !== null
          ? `Recording ${mate.name}.`
          : `Add ${mate.name}’s voice note, or record them here. Ask them first.`;
      controls =
        filling !== null ? (
          <div className="call-controls">
            <Press onClick={() => stopTalking.current?.()}>Done</Press>
          </div>
        ) : (
          <div className="call-controls">
            <VoiceNote label="Add voice note" onFile={(file) => addFile(file, "mate")} />
            <Press quiet onClick={() => void talk("mate")}>
              Record them
            </Press>
            <Press
              quiet
              onClick={() => {
                take();
                setStep("who");
              }}
            >
              Back
            </Press>
          </div>
        );
      break;
    case "answer-words":
      label = `${mate.name}’s side`;
      line = `What did ${mate.name} say, in a few words?`;
      controls = (
        <form
          onSubmit={(event) => {
            event.preventDefault();
            void openResult();
          }}
        >
          <div className="call-fields is-stacked">
            <input
              aria-label={`What ${mate.name} said, in a few words`}
              placeholder="You’re going down"
              autoComplete="off"
              maxLength={90}
              value={mate.words}
              onChange={(event) => setMate({ ...mate, words: event.target.value })}
            />
          </div>
          <div className="call-controls">
            <Press type="submit">Open the result</Press>
            <Press quiet onClick={() => void hear("mate")}>
              Listen
            </Press>
            <Press quiet onClick={() => setStep("answer")}>
              Back
            </Press>
          </div>
        </form>
      );
      break;
    case "done":
      label = HOST;
      line = verdict.join(" ");
      controls = (
        <div className="call-controls">
          {film && <Press onClick={() => void pass("call_result_sent")}>Send the result</Press>}
          <Press quiet onClick={() => void openResult()}>
            Play again
          </Press>
          <Press quiet onClick={() => void remove()}>
            Start another
          </Press>
        </div>
      );
      break;
  }

  const storageNote =
    !kept && (step === "send" || step === "wait")
      ? "This browser can’t save your call. Keep this page open until somebody answers."
      : null;

  return (
    // ph-no-capture: PostHog otherwise sends the text of a pressed button,
    // and here that can be a mate's name.
    <div className="call-screen ph-no-capture" ref={stage} tabIndex={-1} data-step={step}>
      <div className="call-intro">
        <h1 className="serif">You’re on.</h1>
        <p>
          {inSam
            ? "Say your piece. A mate answers. Then the host tells you both what it checked."
            : "Your recordings stay on this device. Full Time never gets them."}
        </p>
      </div>
      {filming ? (
        <div className="call-film">
          <canvas
            ref={canvas}
            width={FILM.width}
            height={FILM.height}
            role="img"
            aria-label="The video your mates will get"
          />
        </div>
      ) : (
        <div className="relative flex min-h-0 flex-1">
          <CallBoard sides={sides} wide={wide} />
          {counting !== null && counting > 0 && (
            <span className="call-count serif" aria-hidden>
              {counting}
            </span>
          )}
        </div>
      )}
      <Panel
        label={label}
        line={line}
        talking={caption?.who === "host"}
        captioned={caption !== null || counting !== null}
        note={note ?? storageNote}
      >
        {controls}
      </Panel>
      {inSam && (
        <p className="call-small">
          Sam and Priya are made up. A computer made their voices, and the host’s.
        </p>
      )}
    </div>
  );
}
