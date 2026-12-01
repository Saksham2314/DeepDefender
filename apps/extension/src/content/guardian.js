/* Guardian activation overlay.
 *
 * Runs once per site per browser session when protection starts. It never
 * blocks the page: the overlay ignores pointer events except for its own
 * Mute / Skip controls, closes itself after ~4s, and detection has already
 * started underneath it. Captions are always shown (accessible text
 * equivalent); the spoken line comes from chrome.tts in the service worker
 * and is skipped when muted, disabled, or under reduced motion.
 */
(() => {
  const cdd = globalThis.__cdd;
  if (cdd.guardian) return;

  const SHOWN_KEY = "cdd:guardian:shown";
  let svgCache = null;
  let showing = false;
  let hidden = Promise.resolve();
  let markHidden = () => {};
  let cssCache = null;

  async function load(path) {
    const res = await fetch(chrome.runtime.getURL(path));
    return res.text();
  }

  async function play({ voice = true, reducedMotion = false } = {}) {
    if (sessionStorage.getItem(SHOWN_KEY)) return;
    sessionStorage.setItem(SHOWN_KEY, "1");
    showing = true;
    hidden = new Promise((r) => (markHidden = r));
    const reduced = reducedMotion || cdd.prefersReducedMotion();

    try {
      svgCache ??= await load("assets/guardian.svg");
      cssCache ??= await load("styles/guardian.css");
    } catch {
      showing = false;
      markHidden();
      return; // assets unavailable: protection continues without the overlay
    }

    const host = document.createElement("div");
    host.setAttribute("data-cdd-ui", "");
    host.style.cssText = "position:fixed;inset:0;z-index:2147483647;pointer-events:none;";
    const root = host.attachShadow({ mode: "closed" });
    root.innerHTML = `
      <style>
        ${cssCache}
        :host { all: initial; }
        .stage { position: fixed; inset: 0; display: flex; flex-direction: column; align-items: center; justify-content: center;
          background: radial-gradient(ellipse at 50% 45%, rgba(10,14,24,0.92) 0%, rgba(0,0,0,0.97) 70%);
          opacity: 0; transition: opacity 600ms ease; font-family: "Space Grotesk", "Inter", system-ui, sans-serif; }
        .stage.on { opacity: 1; }
        .stage.off { opacity: 0; transition-duration: 700ms; }
        .line { max-width: min(680px, 86vw); margin: 0 0 18px; text-align: center; color: #f9fafb; font-size: clamp(17px, 2.2vw, 26px);
          font-weight: 500; line-height: 1.3; letter-spacing: -0.01em; opacity: 0; transform: translateY(8px);
          transition: opacity 900ms ease 500ms, transform 900ms cubic-bezier(0.16,1,0.3,1) 500ms; }
        .stage.on .line { opacity: 0.95; transform: none; }
        .fig { width: min(300px, 46vh); }
        .dust { position: absolute; inset: 0; pointer-events: none; opacity: 0.5;
          background-image: radial-gradient(1px 1px at 20% 30%, #9cc8ff 50%, transparent 51%), radial-gradient(1px 1px at 70% 60%, #9cc8ff 50%, transparent 51%),
          radial-gradient(1px 1px at 40% 80%, #9cc8ff 50%, transparent 51%), radial-gradient(1px 1px at 85% 20%, #9cc8ff 50%, transparent 51%);
          animation: drift 6s linear infinite; }
        @keyframes drift { to { transform: translateY(-24px); } }
        .controls { position: absolute; bottom: 28px; right: 28px; display: flex; gap: 8px; pointer-events: auto; }
        button { all: unset; cursor: pointer; padding: 7px 12px; border: 1px solid rgba(148,163,184,0.3); border-radius: 4px;
          color: #9ca3af; font: 600 11px/1 "JetBrains Mono", ui-monospace, monospace; letter-spacing: 0.16em; background: rgba(17,24,39,0.7); }
        button:hover, button:focus-visible { color: #f9fafb; border-color: #38bdf8; }
        .brand { position: absolute; top: 24px; left: 28px; color: #9ca3af; font: 600 11px/1 "JetBrains Mono", monospace; letter-spacing: 0.2em; }
        @media (prefers-reduced-motion: reduce) { .dust { animation: none; } .line { transition: none; } }
      </style>
      <div class="stage" role="status" aria-live="polite">
        <div class="dust"></div>
        <span class="brand">CDD · PROTECTION ACTIVE</span>
        <p class="line">${cdd.TAGLINE}</p>
        <div class="fig cdd-guardian" data-state="${reduced ? "settled" : "idle"}">${svgCache}</div>
        <div class="controls">
          <button class="mute" type="button">${voice ? "MUTE" : "VOICE OFF"}</button>
          <button class="skip" type="button">SKIP</button>
        </div>
      </div>`;
    document.documentElement.appendChild(host);

    const stage = root.querySelector(".stage");
    const fig = root.querySelector(".fig");
    let closed = false;
    const close = () => {
      if (closed) return;
      closed = true;
      cdd.sendMessage({ type: "guardian:stop" });
      stage.classList.add("off");
      stage.classList.remove("on");
      setTimeout(() => {
        host.remove();
        showing = false;
        markHidden();
      }, 750);
      removeEventListener("keydown", onKey, true);
    };
    const onKey = (e) => e.key === "Escape" && close();
    addEventListener("keydown", onKey, true);
    root.querySelector(".skip").addEventListener("click", close);
    root.querySelector(".mute").addEventListener("click", (e) => {
      cdd.sendMessage({ type: "guardian:stop" });
      cdd.sendMessage({ type: "guardian:mute" });
      e.currentTarget.textContent = "MUTED";
    });

    requestAnimationFrame(() => {
      stage.classList.add("on");
      if (!reduced) requestAnimationFrame(() => (fig.dataset.state = "active"));
    });
    // Speak in sync with the hand rising (~1.1s into the sequence).
    if (voice) setTimeout(() => !closed && cdd.sendMessage({ type: "guardian:speak" }), reduced ? 200 : 1100);
    setTimeout(close, reduced ? 2600 : 4300);
  }

  /** Resolves once the overlay is gone (immediately if it is not showing). */
  const whenHidden = () => (showing ? hidden : Promise.resolve());

  cdd.guardian = { play, whenHidden };
})();
