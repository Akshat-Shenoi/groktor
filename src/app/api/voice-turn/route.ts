import { NextRequest, NextResponse } from "next/server";

const CHAT_ENDPOINT =
  process.env.XAI_CHAT_ENDPOINT ?? "https://api.x.ai/v1/chat/completions";
const CHAT_MODEL = process.env.XAI_CHAT_MODEL ?? "grok-2";

type TurnRole = "user" | "assistant";

interface IncomingTurn {
  role: TurnRole;
  text: string;
}

interface RedditPostSummary {
  title: string;
  url: string;
  subreddit: string;
}

interface XPostSummary {
  text: string;
  url: string;
  author: string;
}

export async function POST(req: NextRequest) {
  const apiKey = process.env.XAI_API_KEY;

  if (!apiKey) {
    return NextResponse.json({ error: "Missing XAI_API_KEY" }, { status: 500 });
  }

  let parsedBody: { conversation?: IncomingTurn[]; userText?: string } | null =
    null;
  try {
    const json = (await req.json()) as unknown;
    if (json && typeof json === "object") {
      parsedBody = json as {
        conversation?: IncomingTurn[];
        userText?: string;
      };
    }
  } catch {
    parsedBody = null;
  }

  const conversation: IncomingTurn[] = parsedBody?.conversation ?? [];
  const latestUserText = parsedBody?.userText?.trim();

  if (!latestUserText) {
    return NextResponse.json(
      { error: "Missing userText in request body" },
      { status: 400 },
    );
  }

  const messages = [
    {
      role: "system" as const,
      content:
        "You are Groktor, an AI health companion powered by Grok. You are not a doctor and you do not provide medical diagnosis or treatment. You help users understand their symptoms, suggest possible next steps, and encourage them to seek professional care when appropriate. Use calm, clear language and avoid sounding alarmist. Never claim to replace a doctor. Respond in EXACTLY ONE sentence every time. When you need more information, that single sentence must contain ONLY ONE follow-up question, and it must end with a single question mark. Do NOT chain multiple questions together with 'and' or 'or', and do NOT use lists or multiple sentences.",
    },
    ...conversation.map((turn: IncomingTurn) => ({
      role: turn.role,
      content: turn.text,
    })),
    {
      role: "user" as const,
      content: latestUserText,
    },
  ];

  try {
    const resp = await fetch(CHAT_ENDPOINT, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify({
        model: CHAT_MODEL,
        messages,
      }),
    });

    if (!resp.ok) {
      const errorText = await resp.text();
      console.error("Grok API error", resp.status, errorText);
      return NextResponse.json(
        { error: "Grok API error" },
        { status: 500 },
      );
    }

    const data: {
      choices?: { message?: { content?: string } }[];
    } = await resp.json();

    const assistantText =
      data.choices?.[0]?.message?.content ??
      "Sorry, I was not able to generate a response right now.";

    let redditPosts: RedditPostSummary[] = [];
    let xPosts: XPostSummary[] = [];

    try {
      // Ask Grok to synthesize a focused Reddit search query from the
      // conversation + latest user text, so we don't just dump raw text into
      // the search string.
      // --- 1. Ask model for a natural Reddit-style search phrase ---
    const redditQueryMessages = [
      {
        role: "system" as const,
        content:
          "Generate a natural Reddit-style search phrase (8–20 words) expressing the user's symptoms. Do not include quotes or punctuation at the beginning or end.",
      },
      ...conversation.map((turn: IncomingTurn) => ({
        role: turn.role,
        content: turn.text,
      })),
      {
        role: "user" as const,
        content: latestUserText,
      },
    ];

    const redditQueryResp = await fetch(CHAT_ENDPOINT, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify({
        model: CHAT_MODEL,
        messages: redditQueryMessages,
      }),
    });

    // --- 2. Extract raw model output or fallback to user text ---
    let redditQuery = latestUserText;
    if (redditQueryResp.ok) {
      const qData: {
        choices?: { message?: { content?: string } }[];
      } = await redditQueryResp.json();

      const raw = qData.choices?.[0]?.message?.content ?? latestUserText;

      // --- 3. Cleanup the model output for safe Reddit search ---
      redditQuery = raw
        .replace(/[\n\r]+/g, " ")           // remove line breaks
        .replace(/^"+|"+$/g, "")            // strip leading/trailing quotes
        .replace(/^'+|'+$/g, "")            // strip single quotes
        .replace(/[.,;:!?]+$/g, "")         // strip trailing punctuation
        .replace(/\s+/g, " ")               // collapse repeated spaces
        .trim()                             // final trim
        .slice(0, 160);                     // safety cap
    }

    // --- 4. Use the query *as-is* (this matches Reddit UI behavior) ---
    const redditSearchString = redditQuery;

    // --- 5. Encode and call Reddit API ---
    const query = encodeURIComponent(redditSearchString);

    const redditResp = await fetch(
      `https://www.reddit.com/search.json?q=${query}&limit=15&sort=relevance&type=link`,
      {
        headers: {
          "User-Agent": "grokter-health-app/0.1 (by u-unknown)",
        },
      },
    );



      if (redditResp.ok) {
        const redditJson: {
          data?: {
            children?: {
              data?: {
                title?: string;
                url?: string;
                subreddit?: string;
                permalink?: string;
              };
            }[];
          };
        } = await redditResp.json();

        const children = redditJson.data?.children ?? [];

        console.log("Reddit search debug", {
          query: decodeURIComponent(query),
          status: redditResp.status,
          totalChildren: children.length,
          sample: children.slice(0, 5).map((child) => {
            const d = child.data as {
              title?: string;
              subreddit?: string;
            };
            return {
              subreddit: d?.subreddit,
              title: d?.title?.slice(0, 80),
            };
          }),
        });

        redditPosts = children
          .map((child) => {
            const d = child.data;
            if (!d || !d.title || !d.permalink || !d.subreddit) return null;
            const url = d.url ?? `https://www.reddit.com${d.permalink}`;
            return {
              title: d.title,
              url,
              subreddit: d.subreddit,
            } as RedditPostSummary;
          })
          .filter((p): p is RedditPostSummary => p !== null);
        redditPosts = redditPosts.slice(0, 3);

        console.log("Reddit posts after filter", {
          count: redditPosts.length,
          posts: redditPosts.map((p) => ({ subreddit: p.subreddit, title: p.title.slice(0, 80) })),
        });
      }
      // X recent search integration (best-effort).
      const xToken = process.env.X_BEARER_TOKEN;
      if (xToken) {
        try {
          // Ask Grok for a separate, X-optimized query focused on discovering
          // relevant social posts about similar symptoms.
          const xQueryMessages = [
            {
              role: "system" as const,
              content:
                "You generate concise X (Twitter) search queries about health experiences. Given the conversation and the latest user message describing symptoms, return a SHORT query of 3-8 words that would find posts from people talking about similar symptoms or experiences. Do not include punctuation or full sentences. Only output the query words.",
            },
            ...conversation.map((turn: IncomingTurn) => ({
              role: turn.role,
              content: turn.text,
            })),
            {
              role: "user" as const,
              content: latestUserText,
            },
          ];

          let xQuery = redditQuery;
          try {
            const xQueryResp = await fetch(CHAT_ENDPOINT, {
              method: "POST",
              headers: {
                "Content-Type": "application/json",
                Authorization: `Bearer ${apiKey}`,
              },
              body: JSON.stringify({
                model: CHAT_MODEL,
                messages: xQueryMessages,
              }),
            });

            if (xQueryResp.ok) {
              const xqData: {
                choices?: { message?: { content?: string } }[];
              } = await xQueryResp.json();
              const rawXQuery =
                xqData.choices?.[0]?.message?.content?.trim() ?? redditQuery;
              xQuery = rawXQuery.replace(/[\n\r]+/g, " ").slice(0, 160);
            }
          } catch {
            xQuery = redditQuery;
          }

          const xEndpoint =
            process.env.X_SEARCH_ENDPOINT ??
            "https://api.x.com/2/tweets/search/all";

          // Build an OR-based keyword query for X and filter out retweets with
          // at least 50 likes: (term1 OR term2 OR term3) -is:retweet min_faves:50
          const terms = xQuery
            .split(/\s+/)
            .map((t) => t.trim())
            .filter(Boolean);
          const baseOr = terms.join(" OR ");
          const orQuery = baseOr
            ? `(${baseOr}) -is:retweet min_likes:50`
            : `${xQuery} -is:retweet min_likes:50`;

          const xResp = await fetch(
            `${xEndpoint}?max_results=10&query=${encodeURIComponent(orQuery)}`,
            {
              method: "GET",
              headers: {
                Authorization: `Bearer ${xToken}`,
              },
            },
          );

          if (xResp.ok) {
            const xJson: {
              data?: { id: string; text: string }[];
            } = await xResp.json();

            const tweets = xJson.data ?? [];
            xPosts = tweets
              .map((t) => {
                const url = `https://x.com/i/web/status/${t.id}`;
                return {
                  text: t.text,
                  url,
                  author: "post",
                } as XPostSummary;
              })
              .slice(0, 3);

            console.log("X search debug", {
              query: redditQuery,
              count: xPosts.length,
              posts: xPosts.map((p) => ({ author: p.author, text: p.text.slice(0, 80) })),
            });
          } else {
            const errText = await xResp.text();
            console.error("X search error", xResp.status, errText);
          }
        } catch (xError) {
          console.error("X search unexpected error", xError);
        }
      }
    } catch (redditError) {
      console.error("Reddit search error", redditError);
      redditPosts = [];
    }

    return NextResponse.json({
      userText: latestUserText,
      assistantText,
      audioBase64: undefined,
      redditPosts,
      xPosts,
    });
  } catch (error) {
    console.error("Unexpected error calling Grok API", error);
    return NextResponse.json(
      { error: "Unexpected error calling Grok API" },
      { status: 500 },
    );
  }
}
