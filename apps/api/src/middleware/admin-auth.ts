import type { Context, Next } from "hono";

// Rejects requests without the right bearer token.
export function adminAuth(adminToken: string) {
  return async (c: Context, next: Next) => {
    const header = c.req.header("authorization");
    const token = header?.startsWith("Bearer ") ? header.slice("Bearer ".length) : undefined;
    if (!token || token !== adminToken) {
      return c.json({ error: "unauthorized" }, 401);
    }
    await next();
  };
}
