import { QueryClient, QueryFunction } from "@tanstack/react-query";

// Bearer-token keys — set by login flows.
//   ep_portal_token_v1 — EmployeePortal PIN login (1-day TTL)
//   admin_token_v1     — AuthContext email/password login (30-day TTL)
export const PORTAL_TOKEN_KEY = "ep_portal_token_v1";
export const ADMIN_TOKEN_KEY = "admin_token_v1";

// Pick the right token for an outgoing /api/* request:
//   - /api/portal/*  → portal token (PIN session)
//   - everything else → admin token if present, otherwise portal token (mobile pages
//     also call shared /api/* endpoints; portal session is the right one for them)
function pickToken(url: string): string | null {
  try {
    if (url.includes("/api/portal/")) {
      return localStorage.getItem(PORTAL_TOKEN_KEY);
    }
    return localStorage.getItem(ADMIN_TOKEN_KEY) || localStorage.getItem(PORTAL_TOKEN_KEY);
  } catch {
    return null;
  }
}

// Mirror of EmployeePortal's localStorage key — duplicated here because
// queryClient runs before any portal component is imported. Keep in sync.
const PORTAL_SESSION_KEY = "ep_session_v5";

// On 401 we redirect to the appropriate login screen. Avoid loops on the
// login page itself + on the /api/auth/me probe (AuthContext handles its own).
function handle401(url: string) {
  try {
    const path = window.location.pathname;
    if (path === "/admin/login") return;
    if (url.endsWith("/api/auth/me")) return;
    // Portal employees see the PIN screen; admins see /admin/login.
    if (path.startsWith("/m/")) {
      // Portal token expired. Clearing only PORTAL_TOKEN_KEY is not enough:
      // EmployeePortal initialises its React `session` state from
      // PORTAL_SESSION_KEY ONCE on mount, so the AppShell would keep rendering
      // with a stale session while every query 401s — the user sees a broken
      // page and never gets sent back to PIN login. Drop the session record
      // and force-navigate to /m/portal so the next render picks up the empty
      // session and shows PinLogin. Only navigate when we actually had a
      // session — bad PIN attempts also 401, and we must NOT reload then.
      localStorage.removeItem(PORTAL_TOKEN_KEY);
      const hadSession = localStorage.getItem(PORTAL_SESSION_KEY) !== null;
      localStorage.removeItem(PORTAL_SESSION_KEY);
      if (hadSession) {
        // Preserve ?dest=... (e.g. a link sent to re-enter visa info) so the
        // forced re-login still lands the user back where they were headed.
        window.location.href = "/m/portal" + window.location.search;
      }
      return;
    }
    if (path.startsWith("/admin")) {
      localStorage.removeItem(ADMIN_TOKEN_KEY);
      const redirect = encodeURIComponent(path + window.location.search);
      window.location.href = `/admin/login?redirect=${redirect}`;
    }
  } catch {}
}

// Wrap window.fetch to:
//   1. Auto-inject Authorization: Bearer for /api/* calls (admin or portal token)
//   2. Auto-redirect on 401 to the appropriate login flow
if (typeof window !== "undefined" && !(window as any).__crewPortalFetchPatched) {
  const orig = window.fetch.bind(window);
  window.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
    let url = "";
    if (typeof input === "string") url = input;
    else if (input instanceof URL) url = input.href;
    else if ((input as Request).url) url = (input as Request).url;

    const isApi = url && (url.startsWith("/api/") || url.includes("/api/"));
    if (isApi) {
      const token = pickToken(url);
      if (token) {
        init = init || {};
        const headers = new Headers(init.headers || {});
        if (!headers.has("Authorization") && !headers.has("authorization")) {
          headers.set("Authorization", `Bearer ${token}`);
        }
        init.headers = headers;
      }
    }

    // A read that hangs (a frozen app waking up, a dead line) or meets the server mid-restart is tried again by itself:
    // 12 s a try, three tries. shortcut: GET /api only — the slowest real one is under 1 s (logs, Dec 2026); raise the 12 s
    // if a read ever needs longer. Anything that changes data is never repeated.
    const again = url.startsWith("/api/") && !(input instanceof Request) && (init?.method ?? "GET").toUpperCase() === "GET" && !init?.signal && typeof AbortSignal.timeout === "function";
    let res!: Response;
    for (let n = 0; ; n++) {
      try {
        res = await orig(input, again ? { ...init, signal: AbortSignal.timeout(12_000) } : init);
        if (!again || n >= 2 || ![502, 503, 504].includes(res.status)) break;
      } catch (e) {
        if (!again || n >= 2) throw e;
      }
      await new Promise(r => setTimeout(r, 1000 * (n + 1)));
    }
    if (isApi && res.status === 401) {
      handle401(url);
    }
    return res;
  };
  (window as any).__crewPortalFetchPatched = true;
}

async function throwIfResNotOk(res: Response) {
  if (!res.ok) {
    const text = (await res.text()) || res.statusText;
    throw new Error(`${res.status}: ${text}`);
  }
}

export async function apiRequest(
  method: string,
  url: string,
  data?: unknown | undefined,
  options?: { timeoutMs?: number },
): Promise<Response> {
  const controller = options?.timeoutMs ? new AbortController() : undefined;
  const timer = controller
    ? setTimeout(() => controller.abort(), options!.timeoutMs)
    : undefined;

  try {
    const res = await fetch(url, {
      method,
      headers: data ? { "Content-Type": "application/json" } : {},
      body: data ? JSON.stringify(data) : undefined,
      credentials: "include",
      signal: controller?.signal,
    });
    await throwIfResNotOk(res);
    return res;
  } catch (err: any) {
    if (err?.name === "AbortError") {
      throw new Error("Request timed out — please try again.");
    }
    throw err;
  } finally {
    if (timer) clearTimeout(timer);
  }
}

type UnauthorizedBehavior = "returnNull" | "throw";
export const getQueryFn: <T>(options: {
  on401: UnauthorizedBehavior;
}) => QueryFunction<T> =
  ({ on401: unauthorizedBehavior }) =>
  async ({ queryKey }) => {
    const res = await fetch(queryKey.join("/") as string, {
      credentials: "include",
    });

    if (unauthorizedBehavior === "returnNull" && res.status === 401) {
      return null;
    }

    await throwIfResNotOk(res);
    return await res.json();
  };

export const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      queryFn: getQueryFn({ on401: "throw" }),
      refetchInterval: false,
      refetchOnWindowFocus: false,
      staleTime: Infinity,
      retry: false,
    },
    mutations: {
      retry: false,
    },
  },
});

// An admin page opened by its address: the store list every page waits for is asked together with the sign-in check,
// not after it. Same request, same answer, kept exactly as long as before.
if (typeof window !== "undefined" && window.location.pathname.startsWith("/admin") && window.location.pathname !== "/admin/login" && localStorage.getItem(ADMIN_TOKEN_KEY)) {
  queryClient.prefetchQuery({ queryKey: ["/api/stores"] });
}

// What failed to load is asked for again when the app comes back to the front or the line returns — no closing and reopening.
if (typeof window !== "undefined") {
  const retryFailed = () => { if (document.visibilityState === "visible") queryClient.refetchQueries({ predicate: q => q.state.status === "error" }); };
  document.addEventListener("visibilitychange", retryFailed);
  window.addEventListener("online", retryFailed);
}
