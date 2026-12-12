import { useState, type FormEvent } from "react";

// Asks for the admin token before showing the app.
export function TokenPrompt({ onSubmit }: { onSubmit: (token: string) => void }) {
  const [value, setValue] = useState("");

  function handleSubmit(e: FormEvent) {
    e.preventDefault();
    if (value.trim()) onSubmit(value.trim());
  }

  return (
    <div className="token-gate">
      <form onSubmit={handleSubmit} className="token-form card">
        <h1>Webhook Lab</h1>
        <p>Enter the admin token to manage endpoints and inspect events.</p>
        <input
          type="password"
          value={value}
          onChange={(e) => setValue(e.target.value)}
          placeholder="Admin token"
          autoFocus
        />
        <button type="submit">Continue</button>
      </form>
    </div>
  );
}
