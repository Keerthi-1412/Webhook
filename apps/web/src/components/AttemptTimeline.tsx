import type { DeliveryAttempt } from "@webhook-lab/shared";

// Table of delivery attempts for one event.
export function AttemptTimeline({ attempts }: { attempts: DeliveryAttempt[] }) {
  if (attempts.length === 0) return <p>No delivery attempts yet.</p>;

  return (
    <table>
      <thead>
        <tr>
          <th>#</th>
          <th>Kind</th>
          <th>Started</th>
          <th>Outcome</th>
          <th>Response</th>
          <th>Target</th>
        </tr>
      </thead>
      <tbody>
        {attempts.map((a) => (
          <tr key={a.id}>
            <td>{a.attemptNumber}</td>
            <td>{a.kind}</td>
            <td>{new Date(a.startedAt).toLocaleString()}</td>
            <td>
              <span className={`badge ${a.outcome === "success" ? "badge-accepted" : "badge-rejected"}`}>
                {a.outcome}
              </span>
              {a.deadLetter && <span className="badge badge-rejected">dead letter</span>}
              {!a.deadLetter && a.outcome === "failed" && a.nextRetryAt && (
                <div className="attempt-note">retrying at {new Date(a.nextRetryAt).toLocaleTimeString()}</div>
              )}
            </td>
            <td>
              {a.responseStatus ?? "—"}
              {a.errorMessage && <div className="error">{a.errorMessage}</div>}
            </td>
            <td>
              <code>{a.targetUrl}</code>
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}
