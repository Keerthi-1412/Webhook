import { useEffect, useState } from "react";
import { onUnauthorized } from "./api.js";
import { clearToken, getToken, setToken } from "./auth.js";
import { DeadLettersPage } from "./components/DeadLettersPage.js";
import { EndpointDetailPage } from "./components/EndpointDetailPage.js";
import { EndpointsPage } from "./components/EndpointsPage.js";
import { EventDetailPage } from "./components/EventDetailPage.js";
import { TokenPrompt } from "./components/TokenPrompt.js";

// Plain view state instead of a router.
type View =
  | { name: "endpoints" }
  | { name: "endpoint"; endpointId: string }
  | { name: "event"; endpointId: string; eventId: string }
  | { name: "dead-letters"; endpointId: string };

export default function App() {
  const [token, setTokenState] = useState<string | null>(() => getToken());
  const [view, setView] = useState<View>({ name: "endpoints" });

  useEffect(() => {
    // Bad token: clear it and show the prompt again.
    onUnauthorized(() => {
      clearToken();
      setTokenState(null);
    });
  }, []);

  if (!token) {
    return (
      <TokenPrompt
        onSubmit={(value) => {
          setToken(value);
          setTokenState(value);
        }}
      />
    );
  }

  return (
    <div className="app">
      <header className="app-header">
        <button type="button" className="link-button app-title" onClick={() => setView({ name: "endpoints" })}>
          Webhook Lab
        </button>
        <button
          type="button"
          className="link-button"
          onClick={() => {
            clearToken();
            setTokenState(null);
          }}
        >
          Sign out
        </button>
      </header>
      <main>
        {view.name === "endpoints" && (
          <EndpointsPage onSelectEndpoint={(id) => setView({ name: "endpoint", endpointId: id })} />
        )}
        {view.name === "endpoint" && (
          <EndpointDetailPage
            endpointId={view.endpointId}
            onBack={() => setView({ name: "endpoints" })}
            onSelectEvent={(eventId) => setView({ name: "event", endpointId: view.endpointId, eventId })}
            onViewDeadLetters={() => setView({ name: "dead-letters", endpointId: view.endpointId })}
          />
        )}
        {view.name === "event" && (
          <EventDetailPage
            eventId={view.eventId}
            onBack={() => setView({ name: "endpoint", endpointId: view.endpointId })}
          />
        )}
        {view.name === "dead-letters" && (
          <DeadLettersPage
            endpointId={view.endpointId}
            onBack={() => setView({ name: "endpoint", endpointId: view.endpointId })}
            onSelectEvent={(eventId) => setView({ name: "event", endpointId: view.endpointId, eventId })}
          />
        )}
      </main>
    </div>
  );
}
