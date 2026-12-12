import type { Endpoint } from "@webhook-lab/shared";
import { useEffect, useState, type FormEvent } from "react";
import { createEndpoint, listEndpoints } from "../api.js";

// Endpoint list with a create form.
export function EndpointsPage({ onSelectEndpoint }: { onSelectEndpoint: (id: string) => void }) {
  const [endpoints, setEndpoints] = useState<Endpoint[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [name, setName] = useState("");
  const [key, setKey] = useState("");
  const [creating, setCreating] = useState(false);

  async function refresh() {
    try {
      setEndpoints(await listEndpoints());
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load endpoints");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    refresh();
  }, []);

  async function handleCreate(e: FormEvent) {
    e.preventDefault();
    if (!name.trim()) return;
    setCreating(true);
    setError(null);
    try {
      await createEndpoint({ name: name.trim(), key: key.trim() || undefined });
      setName("");
      setKey("");
      await refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to create endpoint");
    } finally {
      setCreating(false);
    }
  }

  return (
    <div>
      <section className="card">
        <h2>Create endpoint</h2>
        <form onSubmit={handleCreate} className="inline-form">
          <input placeholder="Name" value={name} onChange={(e) => setName(e.target.value)} />
          <input placeholder="Key (optional)" value={key} onChange={(e) => setKey(e.target.value)} />
          <button type="submit" disabled={creating}>
            {creating ? "Creating…" : "Create"}
          </button>
        </form>
      </section>

      {error && <p className="error">{error}</p>}

      <section className="card">
        <h2>Endpoints</h2>
        {loading ? (
          <p>Loading…</p>
        ) : endpoints.length === 0 ? (
          <p>No endpoints yet. Create one above.</p>
        ) : (
          <table>
            <thead>
              <tr>
                <th>Name</th>
                <th>Inbox URL</th>
                <th>Forwarding</th>
              </tr>
            </thead>
            <tbody>
              {endpoints.map((ep) => {
                const inboxUrl = `${window.location.origin}/in/${ep.key}`;
                return (
                  <tr key={ep.id}>
                    <td>
                      <button type="button" className="link-button" onClick={() => onSelectEndpoint(ep.id)}>
                        {ep.name}
                      </button>
                    </td>
                    <td>
                      <code>{inboxUrl}</code>{" "}
                      <button type="button" onClick={() => navigator.clipboard.writeText(inboxUrl)}>
                        Copy
                      </button>
                    </td>
                    <td>{ep.forwardEnabled && ep.forwardUrl ? ep.forwardUrl : "Capture only"}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </section>
    </div>
  );
}
