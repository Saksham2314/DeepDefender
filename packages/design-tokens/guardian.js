/**
 * The CDD Guardian: canonical SVG markup shared by the website and the
 * browser extension (the extension build writes it to assets/guardian.svg).
 *
 * Animatable groups (by class):
 *   .cdd-g-figure  whole figure (camera push-in)
 *   .cdd-g-eyes    golden eyes (illumination)
 *   .cdd-g-halo    eye bloom
 *   .cdd-g-hand    hand + sleeve (rises into the shush gesture)
 */
export const GUARDIAN_SVG = `<svg class="cdd-guardian-svg" viewBox="0 0 400 500" xmlns="http://www.w3.org/2000/svg" role="img" aria-label="A hooded figure with glowing golden eyes, raising a finger to its lips">
  <defs>
    <radialGradient id="cddg-cloth" cx="50%" cy="30%" r="75%">
      <stop offset="0" stop-color="#141a25"/>
      <stop offset="0.5" stop-color="#090c12"/>
      <stop offset="1" stop-color="#020305"/>
    </radialGradient>
    <radialGradient id="cddg-cavity" cx="50%" cy="44%" r="60%">
      <stop offset="0" stop-color="#000000"/>
      <stop offset="0.7" stop-color="#020306"/>
      <stop offset="1" stop-color="#05070c"/>
    </radialGradient>
    <linearGradient id="cddg-rimL" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0" stop-color="#9cc8ff" stop-opacity="0"/>
      <stop offset="0.25" stop-color="#9cc8ff" stop-opacity="0.55"/>
      <stop offset="0.6" stop-color="#38bdf8" stop-opacity="0.18"/>
      <stop offset="1" stop-color="#38bdf8" stop-opacity="0"/>
    </linearGradient>
    <linearGradient id="cddg-rimR" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0" stop-color="#a78bfa" stop-opacity="0"/>
      <stop offset="0.3" stop-color="#a5b4fc" stop-opacity="0.32"/>
      <stop offset="1" stop-color="#3b82f6" stop-opacity="0"/>
    </linearGradient>
    <linearGradient id="cddg-sleeve" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0" stop-color="#0b0e15"/>
      <stop offset="1" stop-color="#030406"/>
    </linearGradient>
    <radialGradient id="cddg-sheen" cx="34%" cy="22%" r="42%">
      <stop offset="0" stop-color="#9cc8ff" stop-opacity="0.10"/>
      <stop offset="1" stop-color="#9cc8ff" stop-opacity="0"/>
    </radialGradient>
    <linearGradient id="cddg-hand" x1="0" y1="0" x2="1" y2="0">
      <stop offset="0" stop-color="#1b1712"/>
      <stop offset="0.55" stop-color="#0f0d0b"/>
      <stop offset="1" stop-color="#07070a"/>
    </linearGradient>
    <radialGradient id="cddg-halo" cx="50%" cy="50%" r="50%">
      <stop offset="0" stop-color="#f5c451" stop-opacity="0.55"/>
      <stop offset="0.45" stop-color="#f5c451" stop-opacity="0.12"/>
      <stop offset="1" stop-color="#f5c451" stop-opacity="0"/>
    </radialGradient>
    <filter id="cddg-glow" x="-200%" y="-400%" width="500%" height="900%">
      <feGaussianBlur stdDeviation="4.5" result="b1"/>
      <feGaussianBlur in="SourceGraphic" stdDeviation="1.2" result="b2"/>
      <feMerge><feMergeNode in="b1"/><feMergeNode in="b1"/><feMergeNode in="b2"/><feMergeNode in="SourceGraphic"/></feMerge>
    </filter>
  </defs>

  <g class="cdd-g-figure">
    <!-- hood + shoulders -->
    <g>
      <path fill="url(#cddg-cloth)" d="M200 28 C262 30 318 86 330 168 C340 232 332 290 346 340 C372 372 398 420 404 500 L-4 500 C2 420 28 372 54 340 C68 290 60 232 70 168 C82 86 138 30 200 28 Z"/>
      <!-- inner hood lining (depth) -->
      <path fill="#07090f" d="M200 104 C252 104 292 152 296 214 C300 278 270 334 228 360 C214 368 186 368 172 360 C130 334 100 278 104 214 C108 152 148 104 200 104 Z"/>
      <!-- soft key-light sheen on the hood -->
      <path fill="url(#cddg-sheen)" d="M200 28 C262 30 318 86 330 168 C340 232 332 290 346 340 C372 372 398 420 404 500 L-4 500 C2 420 28 372 54 340 C68 290 60 232 70 168 C82 86 138 30 200 28 Z"/>
      <!-- face cavity -->
      <path fill="url(#cddg-cavity)" d="M200 118 C244 118 276 160 280 214 C284 268 262 318 226 344 C214 352 186 352 174 344 C138 318 116 268 120 214 C124 160 156 118 200 118 Z"/>
      <!-- fabric folds -->
      <g fill="none" stroke="#1f2633" stroke-width="1.4" stroke-linecap="round" opacity="0.7">
        <path d="M200 30 C201 60 201 86 200 104"/>
        <path d="M96 150 C88 200 92 262 108 312"/>
        <path d="M304 150 C312 200 308 262 292 312"/>
        <path d="M70 360 C96 392 118 440 126 500"/>
        <path d="M330 360 C304 392 282 440 274 500"/>
        <path d="M150 372 C144 410 140 456 142 500"/>
      </g>
    </g>

    <!-- rim light (cool back light) -->
    <path fill="none" stroke="url(#cddg-rimL)" stroke-width="2.2" stroke-linecap="round" d="M196 30 C138 34 84 88 72 168 C62 232 70 290 56 338 C30 370 8 420 2 500"/>
    <path fill="none" stroke="url(#cddg-rimR)" stroke-width="1.6" stroke-linecap="round" d="M206 30 C262 34 316 88 328 168 C338 232 330 290 344 338"/>
    <path fill="none" stroke="#94a3b8" stroke-opacity="0.16" stroke-width="1.2" d="M150 136 C168 122 232 122 250 136"/>

    <!-- eye bloom -->
    <ellipse class="cdd-g-halo" cx="200" cy="226" rx="78" ry="34" fill="url(#cddg-halo)"/>

    <!-- golden eyes -->
    <g class="cdd-g-eyes" filter="url(#cddg-glow)">
      <path fill="#f5c451" d="M161 226 Q176 217 191 227 Q176 232 161 226 Z"/>
      <path fill="#f5c451" d="M239 226 Q224 217 209 227 Q224 232 239 226 Z"/>
      <ellipse cx="178" cy="226" rx="3.2" ry="1.6" fill="#ffe9a8"/>
      <ellipse cx="222" cy="226" rx="3.2" ry="1.6" fill="#ffe9a8"/>
    </g>

    <!-- lower face barely catching the eye-light: lips + chin -->
    <g fill="none" stroke="#f5c451" stroke-linecap="round">
      <path stroke-opacity="0.22" stroke-width="1.3" d="M182 291 Q192 288 200 290 Q208 288 218 291"/>
      <path stroke-opacity="0.12" stroke-width="1" d="M186 297 Q200 302 214 297"/>
      <path stroke-opacity="0.08" stroke-width="1" d="M172 318 Q200 340 228 318"/>
    </g>

    <!-- hand: sleeve, fist, index finger vertical against the lips -->
    <g class="cdd-g-hand">
      <path fill="url(#cddg-sleeve)" d="M168 392 C164 432 176 470 186 500 L304 500 C292 456 268 414 248 378 Z"/>
      <path fill="none" stroke="url(#cddg-rimR)" stroke-width="1.4" d="M250 382 C270 418 292 458 302 498"/>
      <g transform="translate(206 352) rotate(-11) scale(1.3) translate(-205 -330)">
      <path fill="url(#cddg-hand)" d="M186 312 C177 315 171 327 173 341 C175 357 186 369 204 373 C222 375 237 363 239 345 C241 327 233 312 221 310 L207.5 310 L207.5 318 L192.5 318 L192.5 312 Z"/>
      <path fill="url(#cddg-hand)" d="M192.5 319 L192.5 271 C192.5 262 207.5 262 207.5 271 L207.5 319 Z"/>
      <g fill="none" stroke="#000" stroke-opacity="0.65" stroke-width="1.1" stroke-linecap="round">
        <path d="M182 331 C196 334 216 334 233 330"/>
        <path d="M180 345 C196 348 218 348 236 344"/>
        <path d="M185 358 C198 361 216 361 230 357"/>
      </g>
      <path fill="#14110d" d="M184 318 C174 322 171 334 177 342 C181 347 190 346 194 340 C196 333 193 323 186 318 Z"/>
      <path fill="none" stroke="#f5c451" stroke-opacity="0.18" stroke-width="0.9" d="M178 326 C176 332 177 338 181 342"/>
      <path fill="none" stroke="#000" stroke-opacity="0.7" stroke-width="0.9" d="M193.5 296 C197 297.5 203 297.5 206.5 296"/>
      <!-- finger catches a faint warm light from the eyes -->
      <path fill="none" stroke="#f5c451" stroke-opacity="0.32" stroke-width="1" stroke-linecap="round" d="M193.4 300 L193.4 271 C193.4 265 198 263 201 263"/>
      <path fill="none" stroke="#9cc8ff" stroke-opacity="0.18" stroke-width="1" d="M238 334 C240 346 236 360 224 368"/>
      </g>
    </g>
  </g>
</svg>`;
