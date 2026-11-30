// Entry of the presenter window (presenter.html), opened from the board's
// Facilitate menu or ⌥P. In the browser preview it is a second tab.
import React from "react";
import ReactDOM from "react-dom/client";
import { initTheme, revealWindow } from "../../lib/theme";
import { Audience } from "./WorkshopWall";
import { Presenter } from "./Presenter";
import "../../styles.css";

initTheme();

ReactDOM.createRoot(document.getElementById("root") as HTMLElement).render(
  <React.StrictMode>
    {new URLSearchParams(location.search).has("wall") ? <Audience /> : <Presenter />}
  </React.StrictMode>,
);
revealWindow();
