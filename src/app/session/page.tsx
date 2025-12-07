"use client";

import { useState, useRef, FormEvent, useEffect } from "react";

type Role = "user" | "assistant";

type AudioState = "idle" | "listening" | "processing" | "speaking";

interface ConversationTurn {
  id: string;
  role: Role;
  text: string;
  timestamp: number;
  redditPosts?: {
    title: string;
    url: string;
    subreddit: string;
  }[];
  xPosts?: {
    text: string;
    url: string;
    author: string;
  }[];
}

export default function SessionPage() {
  const [conversation, setConversation] = useState<ConversationTurn[]>([]);
  const [audioState, setAudioState] = useState<AudioState>("idle");
  const [inputText, setInputText] = useState("");
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const recognitionRef = useRef<any | null>(null);
  const transcriptRef = useRef<HTMLDivElement | null>(null);
  const [sessionActive, setSessionActive] = useState(false);
  const sessionActiveRef = useRef(false);
  const suppressRestartRef = useRef(false);

  const sendMessage = async (userText: string) => {
    if (!userText.trim()) return;

    // If the model is currently speaking, interrupt any playback so the user
    // can cut in naturally.
    if (typeof window !== "undefined" && "speechSynthesis" in window) {
      window.speechSynthesis.cancel();
    }
    if (audioRef.current) {
      audioRef.current.pause();
      audioRef.current.currentTime = 0;
    }

    setAudioState("processing");

    const body = JSON.stringify({ conversation, userText });

    const res = await fetch("/api/voice-turn", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
      },
      body,
    });

    if (!res.ok) {
      setAudioState("idle");
      return;
    }

    const data: {
      userText: string;
      assistantText: string;
      audioBase64?: string;
      redditPosts?: {
        title: string;
        url: string;
        subreddit: string;
      }[];
      xPosts?: {
        text: string;
        url: string;
        author: string;
      }[];
    } = await res.json();

    const now = Date.now();
    const nextTurns: ConversationTurn[] = [
      {
        id: `${now}-user`,
        role: "user",
        text: data.userText,
        timestamp: now,
      },
      {
        id: `${now}-assistant`,
        role: "assistant",
        text: data.assistantText,
        redditPosts: data.redditPosts,
        xPosts: data.xPosts,
        timestamp: now + 1,
      },
    ];

    setConversation((prev) => [...prev, ...nextTurns]);

    setInputText("");

    // While Grokter is speaking we temporarily stop recognition so it does not
    // overhear its own output. recognition.onend will see suppressRestartRef
    // and skip auto-restart until speaking has finished.
    if (sessionActiveRef.current && recognitionRef.current) {
      suppressRestartRef.current = true;
      try {
        (recognitionRef.current as any).stop();
      } catch {
        // ignore
      }
    }

    if (data.audioBase64 && audioRef.current) {
      const audioBytes = Uint8Array.from(
        atob(data.audioBase64),
        (c) => c.charCodeAt(0)
      );
      const blob = new Blob([audioBytes.buffer], { type: "audio/mpeg" });
      const url = URL.createObjectURL(blob);
      audioRef.current.src = url;
      setAudioState("speaking");
      audioRef.current.onended = () => {
        URL.revokeObjectURL(url);
        if (sessionActiveRef.current && recognitionRef.current) {
          try {
            setAudioState("listening");
            (recognitionRef.current as any).start();
          } catch {
            setAudioState("idle");
          }
        } else {
          setAudioState("idle");
        }
      };
      audioRef.current.play();
    } else {
      if (typeof window !== "undefined" && "speechSynthesis" in window) {
        const utterance = new SpeechSynthesisUtterance(data.assistantText);
        utterance.onend = () => {
          if (sessionActiveRef.current && recognitionRef.current) {
            try {
              setAudioState("listening");
              (recognitionRef.current as any).start();
            } catch {
              setAudioState("idle");
            }
          } else {
            setAudioState("idle");
          }
        };
        setAudioState("speaking");
        window.speechSynthesis.speak(utterance);
      } else {
        setAudioState("idle");
      }
    }
  };

  const handleMicPress = async () => {
    // Toggle continuous voice session: first click starts listening, second
    // click stops.
    if (recognitionRef.current) {
      const recognition = recognitionRef.current as any;

      if (!sessionActiveRef.current) {
        sessionActiveRef.current = true;
        setSessionActive(true);

        recognition.onresult = async (event: any) => {
          const lastIndex = event.results.length - 1;
          const transcript = event.results[lastIndex][0].transcript;
          setInputText(transcript);
          await sendMessage(transcript);
        };

        recognition.onerror = () => {
          setAudioState("idle");
        };

        recognition.onend = () => {
          if (suppressRestartRef.current) {
            suppressRestartRef.current = false;
            return;
          }

          if (sessionActiveRef.current) {
            // Try to keep listening unless the user has toggled the session off.
            try {
              setAudioState("listening");
              recognition.start();
            } catch {
              setAudioState("idle");
            }
          } else if (audioState === "listening") {
            setAudioState("idle");
          }
        };

        setAudioState("listening");
        try {
          recognition.start();
        } catch {
          setAudioState("idle");
        }
        return;
      }

      // If session is already active, stop listening and end the voice
      // session with a single click.
      sessionActiveRef.current = false;
      setSessionActive(false);
      try {
        recognition.stop();
      } catch {
        // ignore
      }
      setAudioState("idle");

      if (typeof window !== "undefined" && "speechSynthesis" in window) {
        window.speechSynthesis.cancel();
      }
      if (audioRef.current) {
        audioRef.current.pause();
        audioRef.current.currentTime = 0;
      }

      return;
    }

    if (!inputText.trim()) return;
    await sendMessage(inputText);
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!inputText.trim()) return;
    await sendMessage(inputText);
  };

  const label =
    audioState === "idle"
      ? "Tap to speak"
      : audioState === "listening"
      ? "Listening"
      : audioState === "processing"
      ? "Thinking with Grok"
      : "Speaking";

  useEffect(() => {
    if (typeof window === "undefined") return;
    const AnyWindow = window as any;
    const SpeechRecognitionCtor =
      AnyWindow.SpeechRecognition || AnyWindow.webkitSpeechRecognition;

    if (!SpeechRecognitionCtor) return;

    const recognition = new SpeechRecognitionCtor();
    recognition.lang = "en-US";
    recognition.interimResults = false;
    recognition.maxAlternatives = 1;
    recognition.continuous = true;
    recognitionRef.current = recognition;

    return () => {
      try {
        recognition.stop();
      } catch {
        // ignore
      }
      recognitionRef.current = null;
    };
  }, []);

  // Keep the transcript scrolled to the bottom when new messages arrive,
  // without affecting the rest of the page scroll.
  useEffect(() => {
    if (!transcriptRef.current) return;
    const el = transcriptRef.current;
    el.scrollTop = el.scrollHeight;
  }, [conversation.length]);

  const latestContextTurn = [...conversation]
    .reverse()
    .find(
      (turn) =>
        turn.role === "assistant" &&
        ((turn.redditPosts && turn.redditPosts.length > 0) ||
          (turn.xPosts && turn.xPosts.length > 0)),
    );

  return (
    <div className="flex h-screen flex-col bg-black text-zinc-100 overflow-hidden">
      <header className="flex items-center justify-between px-6 py-4 border-b border-zinc-800">
        <div className="text-lg font-semibold tracking-tight">Groktor</div>
        <button
          type="button"
          className="inline-flex h-7 w-7 items-center justify-center rounded-full border border-zinc-700 text-xs text-zinc-400 hover:bg-zinc-900"
        >
          i
        </button>
      </header>
      <main className="flex flex-1 w-full max-w-6xl mx-auto gap-4 px-4 pb-6 pt-4 overflow-hidden min-h-0">
        <section className="hidden lg:flex lg:w-48 flex-col"></section>
        <section className="flex flex-1 flex-col items-center min-h-0 overflow-hidden">
          <div className="flex flex-col items-center justify-center gap-4">
            <button
              type="button"
              onClick={handleMicPress}
              className={
                `relative flex h-28 w-28 items-center justify-center rounded-full text-black transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-zinc-500 disabled:opacity-60 ` +
                (audioState === "idle" || audioState === "processing"
                  ? "bg-zinc-100 hover:bg-zinc-300 shadow-[0_0_25px_rgba(244,244,245,0.25)]"
                  : "bg-zinc-100 shadow-[0_0_35px_rgba(244,244,245,0.45)]")
              }
            >
              <div className="h-16 w-16 rounded-full bg-black" />
              <span
                className={
                  "pointer-events-none absolute inset-0 rounded-full border border-zinc-300/40 " +
                  (sessionActive
                    ? "animate-[ping_1.8s_ease-out_infinite] opacity-80"
                    : "opacity-30")
                }
              />
            </button>
          </div>
          <section
            ref={transcriptRef}
            className="mt-6 w-full max-w-2xl flex-1 overflow-y-auto rounded-2xl border border-zinc-800 bg-zinc-950/40 p-4 space-y-3 min-h-0"
          >
            {conversation.length === 0 ? (
              <p className="text-xs text-zinc-600">
                When you speak, Grokter will transcribe what you said and show its
                response here as a transcript.
              </p>
            ) : (
              conversation.map((turn) => (
                <div
                  key={turn.id}
                  className={
                    turn.role === "user"
                      ? "flex justify-end"
                      : "flex justify-start"
                  }
                >
                  <div className="max-w-[80%]">
                    <div
                      className={
                        turn.role === "user"
                          ? "rounded-2xl bg-zinc-100 text-black px-3 py-2 text-sm"
                          : "rounded-2xl border border-zinc-800 bg-black px-3 py-2 text-sm text-zinc-100"
                      }
                    >
                      {turn.text}
                    </div>
                  </div>
                </div>
              ))
            )}
          </section>
          <form
            onSubmit={handleSubmit}
            className="mt-4 flex w-full max-w-2xl items-center gap-2"
          >
            <input
              type="text"
              placeholder="Describe what you're feeling or ask a question..."
              className="flex-1 rounded-full border border-zinc-800 bg-black px-4 py-2 text-sm text-zinc-100 placeholder:text-zinc-600 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-zinc-600"
              value={inputText}
              onChange={(e) => setInputText(e.target.value)}
            />
            <button
              type="submit"
              className="inline-flex items-center justify-center rounded-full bg-zinc-100 px-4 py-2 text-xs font-medium text-black transition hover:bg-zinc-300 disabled:opacity-60"
              disabled={!inputText.trim() || audioState === "processing"}
            >
              Send
            </button>
          </form>
          <audio ref={audioRef} className="hidden" />
        </section>
        <aside className="hidden md:flex md:w-72 flex-col gap-3">
          <div className="rounded-2xl border border-zinc-800 bg-zinc-950/60 p-3 text-xs text-zinc-500">
            <p className="mb-1 font-medium text-zinc-300">Similar experiences</p>
            <p>
              As Grokter learns about your symptoms, it will surface related
              experiences from Reddit and X here. These are anecdotal and not
              medical advice.
            </p>
          </div>
          <div className="flex-1 rounded-2xl border border-zinc-800 bg-zinc-950/40 p-3 overflow-y-auto space-y-3">
            {!latestContextTurn ? (
              <p className="text-[11px] text-zinc-600">
                Start describing what you&apos;re feeling. When Grokter has enough
                context, you&apos;ll see similar experiences from others here.
              </p>
            ) : (
              <>
                {latestContextTurn.redditPosts &&
                  latestContextTurn.redditPosts.length > 0 && (
                    <div>
                      <p className="mb-1 text-[11px] font-medium uppercase tracking-[0.16em] text-zinc-500">
                        On Reddit
                      </p>
                      <ul className="space-y-1 text-[11px] text-zinc-400">
                        {latestContextTurn.redditPosts.slice(0, 3).map((post, idx) => (
                          <li key={idx} className="truncate">
                            <a
                              href={post.url}
                              target="_blank"
                              rel="noreferrer"
                              className="hover:underline"
                            >
                              r/{post.subreddit}: {post.title}
                            </a>
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}
                {latestContextTurn.xPosts &&
                  latestContextTurn.xPosts.length > 0 && (
                    <div>
                      <p className="mt-3 mb-1 text-[11px] font-medium uppercase tracking-[0.16em] text-zinc-500">
                        On X
                      </p>
                      <ul className="space-y-1 text-[11px] text-zinc-400">
                        {latestContextTurn.xPosts.slice(0, 3).map((post, idx) => (
                          <li key={idx} className="truncate">
                            <a
                              href={post.url}
                              target="_blank"
                              rel="noreferrer"
                              className="hover:underline"
                            >
                              @{post.author}: {post.text}
                            </a>
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}
              </>
            )}
          </div>
        </aside>
      </main>
    </div>
  );
}
