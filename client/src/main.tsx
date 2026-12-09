import { createRoot } from "react-dom/client";
import App from "./App";
import "./index.css";

// A page file that no longer exists (a new version went out while this one was open): load the new version, once.
// A second failure within a minute is left to the "Try again" screen in App.tsx, so it can never loop.
window.addEventListener("vite:preloadError", () => {
  const last = Number(sessionStorage.getItem("crew_reloaded") || 0);
  if (Date.now() - last < 60_000) return;
  sessionStorage.setItem("crew_reloaded", String(Date.now()));
  window.location.reload();
});

createRoot(document.getElementById("root")!).render(<App />);
