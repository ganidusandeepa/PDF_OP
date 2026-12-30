(function () {
  try {
    var t = localStorage.getItem("pdf-op-releases-theme");
    if (t !== "light" && t !== "dark") {
      t = window.matchMedia && window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
    }
    document.documentElement.setAttribute("data-theme", t);
    var meta = document.getElementById("theme-color-meta");
    if (meta) meta.setAttribute("content", t === "dark" ? "#111814" : "#f8f8f5");
  } catch (e) {}
})();
