import React from "react";
import { createRoot } from "react-dom/client";
import App from "./app";
import "./index.css";
import { webTheme } from "./styles/Webtheme"; // Import the theme
import { ThemeProvider } from "./contexts/ThemeContext"; // Assuming you have a ThemeContext

console.log("📱 Desktop App Starting...");

// Global Windows Electron Keyboard Focus Shield:
// Replaces blocking native window.alert() (which locks Chromium <input> cursor focus on Windows)
// with a clean non-blocking toast, and restores WebContents focus after confirm()/print dialogs.
if (typeof window !== "undefined" && window.electron && !window.__vbElectronFocusShieldInstalled) {
  window.__vbElectronFocusShieldInstalled = true;
  const nativeAlert = window.alert ? window.alert.bind(window) : null;
  const nativeConfirm = window.confirm ? window.confirm.bind(window) : null;
  let toastContainer = null;
  let toastTimer = null;

  const showElectronToast = (message) => {
    try {
      if (!document.body) return nativeAlert ? nativeAlert(message) : undefined;
      if (!toastContainer) {
        toastContainer = document.createElement("div");
        toastContainer.id = "electron-nonblocking-toast";
        toastContainer.style.cssText = [
          "position:fixed",
          "bottom:24px",
          "right:24px",
          "z-index:2147483647",
          "max-width:420px",
          "background:#0f172a",
          "color:#ffffff",
          "padding:12px 16px",
          "border-radius:14px",
          "border:1px solid #334155",
          "box-shadow:0 16px 36px rgba(0,0,0,0.35)",
          "font-family:system-ui,-apple-system,Segoe UI,sans-serif",
          "font-size:13px",
          "font-weight:700",
          "line-height:1.4",
          "white-space:pre-line",
          "cursor:pointer",
          "transition:opacity 0.18s ease"
        ].join(";");
        toastContainer.title = "बंद करने के लिए क्लिक करें";
        toastContainer.addEventListener("click", () => {
          if (toastContainer) toastContainer.style.display = "none";
        });
        document.body.appendChild(toastContainer);
      }
      toastContainer.textContent = String(message ?? "");
      toastContainer.style.display = "block";
      if (toastTimer) clearTimeout(toastTimer);
      toastTimer = setTimeout(() => {
        if (toastContainer) toastContainer.style.display = "none";
      }, 4800);
    } catch (e) {
      if (nativeAlert) nativeAlert(message);
    }
  };

  window.alert = (msg) => {
    showElectronToast(msg);
  };

  if (nativeConfirm) {
    window.confirm = (msg) => {
      const res = nativeConfirm(msg);
      try {
        window.electron?.refocusWindow?.();
        setTimeout(() => {
          window.focus?.();
          window.electron?.refocusWindow?.();
        }, 40);
      } catch (e) {}
      return res;
    };
  }

  // If Chromium lost native window focus (e.g. after print or OS dialog), restore it immediately on input click
  document.addEventListener("mousedown", (e) => {
    const el = e?.target;
    if (!el || !el.tagName) return;
    const tag = el.tagName.toUpperCase();
    if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || el.isContentEditable) {
      if (typeof document.hasFocus === "function" && !document.hasFocus()) {
        try {
          window.electron?.refocusWindow?.();
          setTimeout(() => {
            try {
              window.focus?.();
              el.focus?.();
            } catch (err) {}
          }, 30);
        } catch (err) {}
      }
    }
  }, true);
}

if (typeof window !== "undefined" && window.location.protocol === "file:") {
  if (!window.location.hash || window.location.hash === "#") {
    window.location.hash = "#/";
  }
}

const container = document.getElementById("root");
if (!container) {
  console.error("❌ Root element not found!");
  throw new Error("Root element (#root) not found in HTML");
}

console.log("✅ Root element found:", container);

try {
  const root = createRoot(container);
  console.log("✅ React root created");
  
  root.render(
    <ThemeProvider value={webTheme}> {/* Wrap App with ThemeProvider */}
      <App />
    </ThemeProvider>
  );
  console.log("✅ App rendered successfully");
} catch (error) {
  console.error("❌ Failed to render app:", error);
  throw error;
}