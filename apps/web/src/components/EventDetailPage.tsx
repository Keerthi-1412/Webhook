import type { DeliveryAttempt, Event } from "@webhook-lab/shared";
import { useCallback, useEffect, useState } from "react";
import { getEvent, listAttempts, replayEvent } from "../api.js";
import { AttemptTimeline } from "./AttemptTimeline.js";
import { StatusBadge } from "./StatusBadge.js";

const POLL_INTERVAL_MS = 2000;

// One event's headers, body and delivery attempts, with replay.
export function EventDetailPage({ eventId, onBack }: { eventId: string; onBack: () => void }) {
  const [event, setEvent] = useState<Event | null>(null);
  const [attempts, setAttempts] = useState<DeliveryAttempt[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [overrideTarget, setOverrideTarget] = useState("");
  const [replaying, setReplaying] = useState(false);
  const [replayMessage, setReplayMessage] = useState<string | null>(null);
  const [bodyView, setBodyView] = useState<"raw" | "pretty">("raw");

  const loadAttempts = useCallback(async () => {
    setAttempts(await listAttempts(eventId));
  }, [eventId]);

  useEffect(() => {
    getEvent(eventId)
      .then(setEvent)
      .catch((err) => setError(err instanceof Error ? err.message : "Failed to load event"));
  }, [eventId]);

  useEffect(() => {
    loadAttempts().catch((err) => setError(err instanceof Error ? err.message : "Failed to load attempts"));
    // Poll for new attempts.
    const interval = setInterval(() => {
      loadAttempts().catch(() => {});
    }, POLL_INTERVAL_MS);
    return () => clearInterval(interval);
  }, [loadAttempts]);

  async function handleReplay() {
    setReplaying(true);
    setReplayMessage(null);
    setError(null);
    try {
      await replayEvent(eventId, overrideTarget.trim() || undefined);
      setReplayMessage("Replay enqueued.");
      await loadAttempts();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to enqueue replay");
    } finally {
      setReplaying(false);
    }
  }

  if (error && !event) return <p className="error">{error}</p>;
  if (!event) return <p>Loading…</p>;

  // Pretty-print JSON bodies when possible.
  let prettyBody: string | null = null;
  if (event.bodyEncoding === "utf8") {
    try {
      prettyBody = JSON.stringify(JSON.parse(event.bodyRaw), null, 2);
    } catch {
      prettyBody = null;
    }
  }

  return (
    <div>
      <button type="button" className="link-button" onClick={onBack}>
        ← Events
      </button>
      <h2>Event</h2>
      <p className="event-meta">
        {new Date(event.receivedAt).toLocaleString()} · {event.method} {event.path} <StatusBadge status={event.status} />
        {event.signatureValid !== null && (
          <span className={`badge ${event.signatureValid ? "badge-accepted" : "badge-rejected"}`}>
            signature {event.signatureValid ? "valid" : "invalid"}
          </span>
        )}
      </p>
      {event.signatureError && <p className="error">Signature error: {event.signatureError}</p>}
      {event.status === "rejected" && (
        <p className="warning">This event was rejected on ingest; replaying it will resend the original payload.</p>
      )}
      {error && <p className="error">{error}</p>}

      <section className="card">
        <h3>Headers</h3>
        <table>
          <tbody>
            {Object.entries(event.headers).map(([key, value]) => (
              <tr key={key}>
                <td className="header-key">{key}</td>
                <td className="header-value">{value}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>

      {Object.keys(event.query).length > 0 && (
        <section className="card">
          <h3>Query</h3>
          <table>
            <tbody>
              {Object.entries(event.query).map(([key, value]) => (
                <tr key={key}>
                  <td className="header-key">{key}</td>
                  <td className="header-value">{value}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      )}

      <section className="card">
        <div className="section-heading">
          <h3>Body{event.bodyEncoding === "base64" ? " (base64)" : ""}</h3>
          {prettyBody && (
            <div className="view-toggle" role="group" aria-label="Body view">
              <button
                type="button"
                className={bodyView === "raw" ? "toggle-active" : ""}
                onClick={() => setBodyView("raw")}
              >
                Raw
              </button>
              <button
                type="button"
                className={bodyView === "pretty" ? "toggle-active" : ""}
                onClick={() => setBodyView("pretty")}
              >
                Pretty
              </button>
            </div>
          )}
        </div>
        <pre className="body-preview">
          {(bodyView === "pretty" && prettyBody ? prettyBody : event.bodyRaw) || "(empty)"}
        </pre>
      </section>

      <section className="card">
        <h3>Replay</h3>
        <div className="inline-form">
          <input
            placeholder="Override target URL (optional, defaults to endpoint's forward URL)"
            value={overrideTarget}
            onChange={(e) => setOverrideTarget(e.target.value)}
            style={{ minWidth: 360 }}
          />
          <button type="button" onClick={handleReplay} disabled={replaying}>
            {replaying ? "Replaying…" : "Replay"}
          </button>
        </div>
        {replayMessage && <p>{replayMessage}</p>}
      </section>

      <section className="card">
        <h3>Delivery attempts</h3>
        <AttemptTimeline attempts={attempts} />
      </section>
    </div>
  );
}
