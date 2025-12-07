"use client";

import Link from "next/link";

export default function Home() {
  return (
    <div className="flex min-h-screen flex-col bg-black text-zinc-100">
      <header className="flex items-center justify-between px-6 py-4 border-b border-zinc-800">
        <div className="text-lg font-semibold tracking-tight">Groktor</div>
        <div className="text-xs text-zinc-500">Voice-first health companion</div>
      </header>
      <main className="flex flex-1 flex-col items-center justify-center px-6">
        <div className="max-w-xl text-center space-y-6">
          <h1 className="text-4xl font-semibold tracking-tight sm:text-5xl">
            Talk to a Grok-powered health companion.
          </h1>
          <p className="text-sm text-zinc-400 sm:text-base">
            Groktor listens to your symptoms and questions, asks follow-ups, and
            helps you understand what to do next. It is not a doctor and cannot
            provide medical care or handle emergencies.
          </p>
          <div className="flex flex-col items-center gap-3">
            <Link
              href="/session"
              className="inline-flex items-center justify-center rounded-full bg-zinc-100 px-8 py-3 text-sm font-medium text-black transition hover:bg-zinc-300"
            >
              Begin voice session
            </Link>
            <p className="text-[11px] text-zinc-500 max-w-md">
              In an emergency, call your local emergency number immediately.
              Do not rely on Grokter for urgent or life-threatening situations.
            </p>
          </div>
        </div>
      </main>
    </div>
  );
}
