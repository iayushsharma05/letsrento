import React from "react";
import ReactDOM from "react-dom/client";
import { BrowserRouter } from "react-router-dom";
import { Toaster } from "react-hot-toast";


import "@fontsource-variable/nunito-sans";
import "bootstrap/dist/css/bootstrap.min.css";
import "bootstrap/dist/js/bootstrap.bundle.min.js";
import "bootstrap-icons/font/bootstrap-icons.css";

import { AuthProvider } from "./context/AuthContext";


import App from "./App";
import "./theme.css";


if ("serviceWorker" in navigator && window.isSecureContext) {
  navigator.serviceWorker.register("/sw.js").catch(() => console.warn("Could not register notification worker."));
}

ReactDOM.createRoot(document.getElementById("root")).render(
  <AuthProvider>
    <BrowserRouter>
      <App />
      <Toaster
        position="top-center"
        toastOptions={{
          style: { background: "var(--card)", color: "var(--ink)", border: "1px solid var(--line)", borderRadius: "14px" },
          success: { iconTheme: { primary: "var(--action)", secondary: "#fff" } },
        }}
      />
    </BrowserRouter>
  </AuthProvider>
);