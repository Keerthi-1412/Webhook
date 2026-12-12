import type { Endpoint, EventSummary, SigningProvider } from "@webhook-lab/shared";
import { useCallback, useEffect, useState, type FormEvent } from "react";
import { deleteEndpoint, getEndpoint, listEvents, updateEndpoint } from "../api.js";
import { StatusBadge } from "./StatusBadge.js";

const POLL_INTERVAL_MS = 2000;

// Endpoint settings plus a live event list.
export function EndpointDetailPage({
  endpointId,
  onBack,
  onSelectEvent,
  onViewDeadLetters,
}: {
  endpointId: string;
  onBack: () => void;
  onSelectEvent: (eventId: string) => void;
  onViewDeadLetters: () => void;
}) {
  const [endpoint, setEndpoint] = useState<Endpoint | null>(null);
  const [events, setEvents] = useState<EventSummary[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  // Form fields, filled from the loaded endpoint.
  const [name, setName] = useState("");
  const [forwardUrl, setForwardUrl] = useState("");
  const [forwardEnabled, setForwardEnabled] = useState(false);
  const [signingProvider, setSigningProvider] = useState<SigningProvider>("none");
  const [signingSecret, setSigningSecret] = useState("");
  const [retryMaxAttempts, setRetryMaxAttempts] = useState(5);
  const [retryBaseDelayMs, setRetryBaseDelayMs] = useState(1000);
  const [retryMaxDelayMs, setRetryMaxDelayMs] = useState(60_000);

  const loadEndpoint = useCallback(async () => {
    const ep = await getEndpoint(endpointId);
    setEndpoint(ep);
    setName(ep.name);
    setForwardUrl(ep.forwardUrl ?? "");
    setForwardEnabled(ep.forwardEnabled);
    setSigningProvider(ep.signingProvider);
    setRetryMaxAttempts(ep.retryMaxAttempts);
    setRetryBaseDelayMs(ep.retryBaseDelayMs);
    setRetryMaxDelayMs(ep.retryMaxDelayMs);
  }, [endpointId]);

  const loadEvents = useCallback(async () => {
    const page = await listEvents(endpointId, { limit: 50 });
    setEvents(page.events);
  }, [endpointId]);

  useEffect(() => {
    loadEndpoint().catch((err) => setError(err instanceof Error ? err.message : "Failed to load endpoint"));
  }, [loadEndpoint]);

  useEffect(() => {
    loadEvents().catch((err) => setError(err instanceof Error ? err.message : "Failed to load events"));
    // Poll for new events.
    const interval = setInterval(() => {
      loadEvents().catch(() => {});
    }, POLL_INTERVAL_MS);
    return () => clearInterval(interval);
  }, [loadEvents]);

  async function handleSave(e: FormEvent) {
    e.preventDefault();
    setSaving(true);
    setError(null);
    try {
      await updateEndpoint(endpointId, {
        name,
        forwardUrl: forwardUrl.trim() || null,
        forwardEnabled,
        signingProvider,
        // Keep the old secret unless a new one was typed.
        ...(signingSecret ? { signingSecret } : {}),
        retryMaxAttempts,
        retryBaseDelayMs,
        retryMaxDelayMs,
      });
      setSigningSecret("");
      await loadEndpoint();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to save endpoint");
    } finally {
      setSaving(false);
    }
  }

  async function handleDelete() {
    if (!window.confirm("Delete this endpoint and all its events?")) return;
    await deleteEndpoint(endpointId);
    onBack();
  }

  if (!endpoint) return <p>Loading…</p>;

  const inboxUrl = `${window.location.origin}/in/${endpoint.key}`;

  return (
    <div>
      <button type="button" className="link-button" onClick={onBack}>
        ← Endpoints
      </button>
      <h2>{endpoint.name}</h2>
      <p>
        Inbox URL: <code>{inboxUrl}</code>{" "}
        <button type="button" onClick={() => navigator.clipboard.writeText(inboxUrl)}>
          Copy
        </button>{" "}
        <button type="button" className="link-button" onClick={onViewDeadLetters}>
          Dead letters
        </button>
      </p>

      {error && <p className="error">{error}</p>}

      <section className="card">
        <h3>Settings</h3>
        <form onSubmit={handleSave} className="settings-form">
          <label>
            Name
            <input value={name} onChange={(e) => setName(e.target.value)} />
          </label>
          <label>
            Forward URL
            <input
              value={forwardUrl}
              onChange={(e) => setForwardUrl(e.target.value)}
              placeholder="http://host.docker.internal:3000/webhook"
            />
          </label>
          <label className="checkbox-label">
            <input type="checkbox" checked={forwardEnabled} onChange={(e) => setForwardEnabled(e.target.checked)} />
            Forwarding enabled
          </label>
          <label>
            Signing provider
            <select value={signingProvider} onChange={(e) => setSigningProvider(e.target.value as SigningProvider)}>
              <option value="none">None</option>
              <option value="github">GitHub</option>
              <option value="stripe">Stripe</option>
            </select>
          </label>
          <label>
            Signing secret
            <input
              type="password"
              value={signingSecret}
              onChange={(e) => setSigningSecret(e.target.value)}
              placeholder={endpoint.signingSecret ? `current: ${endpoint.signingSecret}` : "not set"}
            />
          </label>
          <label>
            Retry max attempts
            <input
              type="number"
              min={1}
              value={retryMaxAttempts}
              onChange={(e) => setRetryMaxAttempts(Number(e.target.value))}
            />
          </label>
          <label>
            Retry base delay (ms)
            <input
              type="number"
              min={0}
              value={retryBaseDelayMs}
              onChange={(e) => setRetryBaseDelayMs(Number(e.target.value))}
            />
          </label>
          <label>
            Retry max delay (ms)
            <input
              type="number"
              min={0}
              value={retryMaxDelayMs}
              onChange={(e) => setRetryMaxDelayMs(Number(e.target.value))}
            />
          </label>
          <div className="form-actions">
            <button type="submit" disabled={saving}>
              {saving ? "Saving…" : "Save settings"}
            </button>
            <button type="button" className="danger" onClick={handleDelete}>
              Delete endpoint
            </button>
          </div>
        </form>
      </section>

      <section className="card">
        <h3>Events</h3>
        {events.length === 0 ? (
          <p>No events yet. Send a request to the inbox URL above.</p>
        ) : (
          <table>
            <thead>
              <tr>
                <th>Received</th>
                <th>Method</th>
                <th>Status</th>
                <th>Content type</th>
              </tr>
            </thead>
            <tbody>
              {events.map((ev) => (
                <tr key={ev.id} className="clickable" onClick={() => onSelectEvent(ev.id)}>
                  <td>{new Date(ev.receivedAt).toLocaleString()}</td>
                  <td>{ev.method}</td>
                  <td>
                    <StatusBadge status={ev.status} />
                  </td>
                  <td>{ev.contentType ?? "—"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>
    </div>
  );
}
