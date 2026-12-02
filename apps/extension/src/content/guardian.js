/* Guardian activation screen.
 *
 * Shown once per site per browser session, as early as document_start. The
 * dark screen is opaque from its first frame and stays up until protection
 * reports that everything on screen has been checked (text, text inside
 * images, 18+ images), then fades away. It never waits forever: Skip / Escape
 * close it, and it gives up after MAX_MS. Silent (no voice). Skipped when the
 * guardian is turned off; under reduced motion it appears without animation.
 */
(() => {
  const cdd = globalThis.__cdd;
  if (cdd.guardian) return;

  const SHOWN_KEY = "cdd:guardian:shown";
  const MIN_MS = 1500; // long enough to read the line, never a flicker
  const MAX_MS = 15000; // a slow page or a failed request never locks the user out
  let showing = false;
  let hidden = Promise.resolve();
  let markHidden = () => {};
  let close = () => {};
  let setStatusText = () => {};

  async function load(path) {
    const res = await fetch(chrome.runtime.getURL(path));
    return res.text();
  }

  /** Has the guardian already been shown for this site in this tab session? */
  const alreadyShown = () => {
    try {
      return !!sessionStorage.getItem(SHOWN_KEY);
    } catch {
      return true;
    }
  };

  /**
   * Show the guardian (if not shown yet this session). It closes once `until`
   * resolves (and at least MIN_MS have passed), on Skip/Escape, or after MAX_MS.
   * @returns {boolean} whether it is showing
   */
  function show({ reducedMotion = false, until = new Promise(() => {}) } = {}) {
    if (showing) return true;
    if (alreadyShown()) return false;
    try {
      sessionStorage.setItem(SHOWN_KEY, "1");
    } catch {
      /* storage blocked: show it anyway */
    }
    showing = true;
    hidden = new Promise((r) => (markHidden = r));
    const reduced = reducedMotion || cdd.prefersReducedMotion();
    const started = performance.now();

    const host = document.createElement("div");
    host.setAttribute("data-cdd-ui", "");
    host.setAttribute("data-cdd-guardian", "");
    host.style.cssText = "position:fixed;inset:0;z-index:2147483647;";
    const root = host.attachShadow({ mode: "closed" });
    root.innerHTML = `
      <style>
        :host { all: initial; }
        .stage { position: fixed; inset: 0; display: flex; flex-direction: column; align-items: center; justify-content: center;
          background: radial-gradient(ellipse at 50% 45%, #0a0e18 0%, #000 70%); pointer-events: auto;
          opacity: 1; font-family: "Space Grotesk", "Inter", system-ui, sans-serif; }
        .stage.off { pointer-events: none; animation: glitch-out 500ms steps(1, end) forwards; }
        @keyframes glitch-out {
          0% { clip-path: none; filter: none; transform: none; opacity: 1; }
          12% { clip-path: inset(10% 0 62% 0); transform: translateX(-14px); filter: hue-rotate(80deg); }
          24% { clip-path: inset(48% 0 18% 0); transform: translateX(16px); filter: hue-rotate(-60deg) saturate(3); }
          36% { clip-path: inset(0 0 40% 0); transform: translateX(-6px) skewX(8deg); filter: none; opacity: 0.85; }
          52% { clip-path: inset(30% 0 30% 0); transform: scaleY(0.4); opacity: 0.6; }
          68% { clip-path: inset(49% 0 49% 0); transform: scaleY(0.05) scaleX(1.2); opacity: 0.5; }
          84% { clip-path: inset(49.6% 30% 49.6% 30%); transform: none; opacity: 0.3; }
          100% { clip-path: inset(50% 50% 50% 50%); opacity: 0; }
        }
        .scan { position: absolute; inset: 0; pointer-events: none;
          background: repeating-linear-gradient(0deg, rgba(255,255,255,0.035) 0 1px, transparent 1px 3px);
          animation: flicker 3.2s steps(1, end) infinite; }
        .scan::after { content: ""; position: absolute; left: 0; right: 0; height: 18vh; top: -18vh;
          background: linear-gradient(180deg, transparent, rgba(56,189,248,0.06), transparent);
          animation: roll 4.5s linear infinite; }
        @keyframes roll { to { transform: translateY(136vh); } }
        @keyframes flicker { 0%, 100% { opacity: 1; } 47% { opacity: 0.6; } 48% { opacity: 1; } 83% { opacity: 0.75; } 84% { opacity: 1; } }
        .tear { position: absolute; left: 0; right: 0; height: 7px; pointer-events: none; opacity: 0;
          background: linear-gradient(90deg, transparent 4%, rgba(56,189,248,0.5) 4% 38%, transparent 38% 55%, rgba(236,72,153,0.45) 55% 81%, transparent 81%);
          animation: tear 3.7s steps(1, end) infinite; }
        .tear.t2 { height: 3px; animation-duration: 2.9s; animation-delay: -1.6s; }
        @keyframes tear {
          0% { opacity: 0; top: 30%; }
          58% { opacity: 1; top: 22%; transform: translateX(-30px); }
          61% { opacity: 1; top: 64%; transform: translateX(24px); }
          64% { opacity: 0; }
          86% { opacity: 1; top: 47%; transform: translateX(-12px); }
          88% { opacity: 0; }
        }
        .glitch { position: relative; }
        .glitch::before, .glitch::after { content: attr(data-text); position: absolute; inset: 0; pointer-events: none; }
        .glitch::before { color: #38bdf8; animation: split-a 2.8s steps(1, end) infinite; clip-path: inset(100% 0 0 0); }
        .glitch::after { color: #ec4899; animation: split-b 2.8s steps(1, end) infinite; clip-path: inset(100% 0 0 0); }
        @keyframes split-a {
          0%, 100% { clip-path: inset(100% 0 0 0); transform: none; }
          70% { clip-path: inset(12% 0 58% 0); transform: translate(-3px, 0); }
          73% { clip-path: inset(60% 0 8% 0); transform: translate(4px, 0); }
          76% { clip-path: inset(100% 0 0 0); transform: none; }
          93% { clip-path: inset(40% 0 35% 0); transform: translate(-5px, 0); }
          95% { clip-path: inset(100% 0 0 0); }
        }
        @keyframes split-b {
          0%, 100% { clip-path: inset(100% 0 0 0); transform: none; }
          71% { clip-path: inset(48% 0 20% 0); transform: translate(3px, 0); }
          74% { clip-path: inset(5% 0 70% 0); transform: translate(-4px, 0); }
          77% { clip-path: inset(100% 0 0 0); transform: none; }
          94% { clip-path: inset(66% 0 10% 0); transform: translate(5px, 0); }
          96% { clip-path: inset(100% 0 0 0); }
        }
        .line.glitch { animation: jolt 2.8s steps(1, end) infinite; }
        @keyframes jolt { 0%, 100% { text-shadow: none; } 70% { text-shadow: -2px 0 rgba(56,189,248,0.7), 2px 0 rgba(236,72,153,0.7); }
          73% { text-shadow: 3px 0 rgba(56,189,248,0.7), -3px 0 rgba(236,72,153,0.7); } 76% { text-shadow: none; } }
        .status::after { content: "_"; margin-left: 2px; animation: blink 1s steps(1, end) infinite; }
        @keyframes blink { 50% { opacity: 0; } }
        .line { max-width: min(680px, 86vw); margin: 0 0 18px; text-align: center; color: #f9fafb; font-size: clamp(17px, 2.2vw, 26px);
          font-weight: 500; line-height: 1.3; letter-spacing: -0.01em; opacity: 0; transform: translateY(8px);
          transition: opacity 900ms ease 300ms, transform 900ms cubic-bezier(0.16,1,0.3,1) 300ms; }
        .stage.on .line { opacity: 0.95; transform: none; }
        .fig { width: min(300px, 46vh); min-height: 1px; }
        .status { margin-top: 14px; color: #9ca3af; font: 600 11px/1.4 "JetBrains Mono", ui-monospace, monospace; letter-spacing: 0.16em; text-transform: uppercase; }
        .dust { position: absolute; inset: 0; pointer-events: none; opacity: 0.5;
          background-image: radial-gradient(1px 1px at 20% 30%, #9cc8ff 50%, transparent 51%), radial-gradient(1px 1px at 70% 60%, #9cc8ff 50%, transparent 51%),
          radial-gradient(1px 1px at 40% 80%, #9cc8ff 50%, transparent 51%), radial-gradient(1px 1px at 85% 20%, #9cc8ff 50%, transparent 51%);
          animation: drift 6s linear infinite; }
        @keyframes drift { to { transform: translateY(-24px); } }
        .controls { position: absolute; bottom: 28px; right: 28px; display: flex; gap: 8px; }
        button { all: unset; cursor: pointer; padding: 7px 12px; border: 1px solid rgba(148,163,184,0.3); border-radius: 4px;
          color: #9ca3af; font: 600 11px/1 "JetBrains Mono", ui-monospace, monospace; letter-spacing: 0.16em; background: rgba(17,24,39,0.7); }
        button:hover, button:focus-visible { color: #f9fafb; border-color: #38bdf8; }
        .brand { position: absolute; top: 24px; left: 28px; color: #9ca3af; font: 600 11px/1 "JetBrains Mono", monospace; letter-spacing: 0.2em; }
        @media (prefers-reduced-motion: reduce) {
          .dust, .scan, .scan::after, .tear, .glitch::before, .glitch::after, .line.glitch, .status::after { animation: none; }
          .tear { display: none; }
          .line { transition: none; }
          .stage.off { animation: none; opacity: 0; }
        }
      </style>
      <style class="guardian-css"></style>
      <div class="stage" role="status" aria-live="polite">
        <div class="dust"></div>
        <div class="scan"></div>
        <div class="tear"></div>
        <div class="tear t2"></div>
        <span class="brand glitch" data-text="CDD · PROTECTION ACTIVE">CDD · PROTECTION ACTIVE</span>
        <p class="line glitch"></p>
        <div class="fig cdd-guardian" data-state="${reduced ? "settled" : "idle"}"></div>
        <p class="status">Checking this page…</p>
        <div class="controls"><button class="skip" type="button">SKIP</button></div>
      </div>`;
    document.documentElement.appendChild(host);

    const stage = root.querySelector(".stage");
    const fig = root.querySelector(".fig");
    const status = root.querySelector(".status");
    const line = root.querySelector(".line");
    line.textContent = cdd.TAGLINE;
    line.dataset.text = cdd.TAGLINE;
    setStatusText = (t) => (status.textContent = t);

    // Artwork loads after the screen is already up.
    Promise.all([load("assets/guardian.svg"), load("styles/guardian.css")])
      .then(([svg, css]) => {
        root.querySelector(".guardian-css").textContent = css;
        fig.innerHTML = svg;
        if (!reduced) requestAnimationFrame(() => (fig.dataset.state = "active"));
      })
      .catch(() => {});

    let closed = false;
    close = () => {
      if (closed) return;
      closed = true;
      clearTimeout(maxTimer);
      stage.classList.add("off");
      removeEventListener("keydown", onKey, true);
      setTimeout(() => {
        host.remove();
        showing = false;
        markHidden();
      }, reduced ? 0 : 520);
    };
    const onKey = (e) => e.key === "Escape" && close();
    addEventListener("keydown", onKey, true);
    root.querySelector(".skip").addEventListener("click", () => close());
    const maxTimer = setTimeout(() => close(), MAX_MS);
    requestAnimationFrame(() => stage.classList.add("on"));

    Promise.resolve(until).then(() => {
      const wait = Math.max(0, (reduced ? 600 : MIN_MS) - (performance.now() - started));
      setTimeout(() => close(), wait);
    });
    return true;
  }

  /** Update the status line under the guardian ("Checking this page… 12 left"). */
  const setStatus = (text) => setStatusText(text);

  /** Close now (e.g. protection turned out to be inactive). */
  const hide = () => close();

  /** Resolves once the screen is gone (immediately if it is not showing). */
  const whenHidden = () => (showing ? hidden : Promise.resolve());

  cdd.guardian = { show, setStatus, hide, whenHidden, alreadyShown };
})();
