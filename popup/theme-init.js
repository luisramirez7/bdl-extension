// Runs before the body parses so the popup paints in the correct theme
// (avoids a dark-to-light flash on light-mode users, and vice versa).
// MV3's strict CSP forbids inline <script>, so this lives in its own file.
(function () {
  try {
    var t = localStorage.getItem("bch.theme");
    if (t !== "light" && t !== "dark") {
      t = matchMedia("(prefers-color-scheme: light)").matches ? "light" : "dark";
    }
    document.documentElement.setAttribute("data-theme", t);
  } catch (_) {
    document.documentElement.setAttribute("data-theme", "dark");
  }
})();
