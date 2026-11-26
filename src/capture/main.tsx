import React from "react";
import ReactDOM from "react-dom/client";
import { initTheme } from "../lib/theme";
import { CaptureApp } from "./CaptureApp";
import "../styles.css";

initTheme();

ReactDOM.createRoot(document.getElementById("root") as HTMLElement).render(
  <React.StrictMode>
    <CaptureApp />
  </React.StrictMode>,
);
