import ReactDOM from "react-dom/client";
import App from "./App";

// Overlay and preview windows are transparent — flag <html> before first paint
// so the dark app background never flashes over the live screen behind it.
if (
  window.location.hash.startsWith("#/overlay") ||
  window.location.hash.startsWith("#/preview")
) {
  document.documentElement.classList.add("sx-overlay-mode");
}

// No StrictMode: its double-mount in dev races Fabric.js's async dispose()
// against re-init on the same <canvas>, corrupting the editor view.
ReactDOM.createRoot(document.getElementById("root") as HTMLElement).render(<App />);
