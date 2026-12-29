import { useEffect, useState } from "react";

export default function AskCard({ result, formValues }) {
  const [messages, setMessages] = useState([]);
  const [input, setInput] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  // Reset conversation whenever a new patient assessment runs
  useEffect(() => {
    setMessages([]);
    setInput("");
    setError("");
  }, [result?.timestamp]);

  if (!result) return null;

  const topDriver = result.risk_drivers?.[0]?.label || "the top factor";
  const starterPrompts = [
    `Why is this risk ${result.risk_percent.toFixed(1)}%?`,
    `What does "${topDriver}" mean?`,
    "Which modifiable marker should we focus on first?",
  ];

  const sendQuestion = async (rawText) => {
    const q = (rawText ?? input).trim();
    if (!q || busy) return;

    const nextHistory = [...messages, { role: "user", content: q }];
    setMessages(nextHistory);
    setInput("");
    setError("");
    setBusy(true);

    try {
      const res = await fetch("/api/ask", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          question: q,
          risk_percent: result.risk_percent,
          risk_tier: result.risk_tier.level,
          risk_drivers: result.risk_drivers || [],
          derived_vitals: result.derived_vitals || {},
          imputed_count: result.completeness?.imputed_count || 0,
          patient_values: formValues || {},
          history: messages.slice(-6),
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.detail || "Unable to get an answer right now.");
        return;
      }
      setMessages((prev) => [...prev, { role: "assistant", content: data.answer }]);
    } catch {
      setError("Could not reach the backend assistant endpoint.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="ask-card no-print">
      <div className="subhead-row">
        <h4>Ask About This Result</h4>
        <div className="ask-head-right">
          <span className="source-pill">Gemini AI</span>
          {messages.length > 0 && (
            <button
              type="button"
              className="link-btn"
              onClick={() => {
                setMessages([]);
                setError("");
              }}
            >
              Clear
            </button>
          )}
        </div>
      </div>

      {messages.length === 0 && (
        <div className="ask-starters">
          {starterPrompts.map((p) => (
            <button
              key={p}
              type="button"
              className="starter-chip"
              onClick={() => sendQuestion(p)}
              disabled={busy}
            >
              {p}
            </button>
          ))}
        </div>
      )}

      {messages.length > 0 && (
        <div className="ask-thread" aria-live="polite">
          {messages.map((m, idx) => (
            <div key={idx} className={`ask-bubble is-${m.role}`}>
              {m.content}
            </div>
          ))}
          {busy && <div className="ask-bubble is-assistant is-typing">Thinking…</div>}
        </div>
      )}

      {error && <p className="dropzone-msg is-err">{error}</p>}

      <form
        className="ask-form"
        onSubmit={(e) => {
          e.preventDefault();
          sendQuestion();
        }}
      >
        <input
          type="text"
          value={input}
          onChange={(e) => setInput(e.target.value)}
          placeholder="Ask about a marker, risk tier, or next step…"
          maxLength={500}
          disabled={busy}
        />
        <button type="submit" className="btn-dark-sm" disabled={busy || !input.trim()}>
          Ask
        </button>
      </form>
      <p className="ask-disclaimer">
        Grounded in this assessment only · Informational, not medical advice.
      </p>
    </div>
  );
}
