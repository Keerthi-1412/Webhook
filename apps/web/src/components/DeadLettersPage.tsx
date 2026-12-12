import type { DeliveryAttempt } from "@webhook-lab/shared";
import { useEffect, useState } from "react";
import { listDeadLetters, replayEvent } from "../api.js";

// Dead-lettered attempts with a replay button.
export function DeadLettersPage({
  endpointId,
  onBack,
  onSelectEvent,
}: {
  endpointId: string;
  onBack: () => void;
  onSelectEvent: (eventId: string) => void;
}) {
  const [deadLetters, setDeadLetters] = useState<DeliveryAttempt[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [replayingId, setReplayingId] = useState<string | null>(null);

  async function refresh() {
    try {
      setDeadLetters(await listDeadLetters(endpointId));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load dead letters");
    }
  }

  useEffect(() => {
    refresh();
  }, [endpointId]);

  async function handleReplay(attempt: DeliveryAttempt) {
    setReplayingId(attempt.id);
    try {
      await replayEvent(attempt.eventId, attempt.targetUrl);
      await refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to replay");
    } finally {
      setReplayingId(null);
    }
  }

  return (
    <div>
      <button type="button" className="link-button" onClick={onBack}>
        ← Endpoint
      </button>
      <h2>Dead letters</h2>
      {error && <p className="error">{error}</p>}
      {deadLetters.length === 0 ? (
        <p>No dead-lettered deliveries.</p>
      ) : (
        <table>
          <thead>
            <tr>
              <th>Attempt</th>
              <th>Target</th>
              <th>Response</th>
              <th>Failed at</th>
              <th></th>
            </tr>
          </thead>
          <tbody>
            {deadLetters.map((a) => (
              <tr key={a.id}>
                <td>
                  <button type="button" className="link-button" onClick={() => onSelectEvent(a.eventId)}>
                    #{a.attemptNumber}
                  </button>
                </td>
                <td>
                  <code>{a.targetUrl}</code>
                </td>
                <td>{a.responseStatus ?? a.errorMessage ?? "—"}</td>
                <td>{a.finishedAt ? new Date(a.finishedAt).toLocaleString() : "—"}</td>
                <td>
                  <button type="button" onClick={() => handleReplay(a)} disabled={replayingId === a.id}>
                    {replayingId === a.id ? "Replaying…" : "Replay"}
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}
