/*
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/.
 */
export const batchDownloadPanelStyles = `
:host {
  all: initial;
  --surface: #151923;
  --text: #f5f7fc;
  --muted: #b2bbce;
  --line: #344057;
  --accent: #414ce0;
  --notice: #a6e4d6;
  --warning: #ffda8a;
  --error: #ffacae;
  color-scheme: dark;
  position: fixed;
  z-index: 2147483600;
  inset-block-start: min(17vh, 9rem);
  inset-inline-end: 16px;
  color: var(--text);
  font: 14px/1.45 system-ui, sans-serif;
}
:host([hidden]), [hidden] { display: none !important; }
@media (prefers-color-scheme: light) {
  :host {
    --surface: #fff;
    --text: #172037;
    --muted: #52617b;
    --line: #d7deec;
    --notice: #086451;
    --warning: #795115;
    --error: #a2272f;
    color-scheme: light;
  }
}
*, *::before, *::after { box-sizing: border-box; }
button, input { font: inherit; }
button { cursor: pointer; }
button:disabled { cursor: default; opacity: .55; }
:focus-visible { outline: 2px solid #6f7aff; outline-offset: 2px; }
.launcher {
  display: grid;
  place-items: center;
  inline-size: 44px;
  block-size: 44px;
  padding: 9px;
  border: 1px solid var(--line);
  border-radius: 13px;
  background: var(--surface);
  box-shadow: 0 3px 12px #050b2426;
}
.launcher[aria-expanded="true"], .launcher:hover { border-color: #6f7aff; }
.launcher svg { display: block; inline-size: 24px; block-size: 24px; }
.panel {
  position: absolute;
  inset-block-start: 0;
  inset-inline-end: calc(100% + 10px);
  display: flex;
  flex-direction: column;
  inline-size: min(366px, calc(100vw - 86px));
  max-block-size: min(70vh, 610px);
  border: 1px solid var(--line);
  border-radius: 14px;
  background: var(--surface);
  box-shadow: 0 12px 32px #050b243d;
}
@media (max-width: 540px) {
  .panel {
    inset-block-start: calc(100% + 8px);
    inset-inline-end: 0;
    inline-size: min(366px, calc(100vw - 32px));
  }
}
h2 { margin: 0; padding: 14px 15px 11px; font-size: 16px; font-weight: 700; }
.filters label, .post { display: flex; align-items: center; gap: 9px; cursor: pointer; }
.filters { display: flex; flex-wrap: wrap; gap: 8px 18px; padding: 7px 15px 9px; }
input[type="checkbox"] { flex: none; inline-size: 16px; block-size: 16px; margin: 0; accent-color: var(--accent); }
ul { min-block-size: 0; margin: 0; padding: 0; overflow: auto; overscroll-behavior: contain; list-style: none; }
li { border-block-start: 1px solid var(--line); }
.post { min-block-size: 53px; padding: 8px 15px; cursor: pointer; }
.post:hover { background: #6975bd19; }
.post img { flex: none; inline-size: 38px; block-size: 38px; border-radius: 5px; object-fit: cover; }
.post-copy { min-inline-size: 0; overflow-wrap: anywhere; }
.post-copy strong { font-size: 13px; }
.excerpt {
  display: -webkit-box;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 2;
  overflow: hidden;
  color: var(--muted);
  font-size: 12px;
}
.history { display: block; color: var(--warning); font-size: 11px; }
footer {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 7px;
  flex-wrap: wrap;
  padding: 11px 15px;
  border-block-start: 1px solid var(--line);
}
.count { color: var(--muted); font-variant-numeric: tabular-nums; }
.primary {
  padding: 6px 11px;
  border: 0;
  border-radius: 7px;
  background: var(--accent);
  color: white;
  font-weight: 650;
}
.primary:hover:enabled { background: #3842c7; }
.secondary {
  padding: 5px 10px;
  border: 1px solid var(--line);
  border-radius: 7px;
  color: var(--text);
  background: var(--surface);
}
.lookup { display: block; color: var(--muted); font-size: 11px; }
.notice { margin: 0; padding: 4px 15px 11px; color: var(--muted); overflow-wrap: anywhere; }
.notice[data-kind="error"] { color: var(--error); }
.notice[data-kind="success"] { color: var(--notice); }
`
