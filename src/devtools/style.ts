/**
 * The dev tools' colours. The panel lives in a shadow root, so an Add On's styles don't reach
 * it and its styles don't reach the Add On; these are CSS variables on that root, light or dark
 * with the visitor's system setting.
 */

/** The colours, as CSS values the panel's inline styles use. */
export interface PanelStyle {
  text: string;
  mutedText: string;
  errorText: string;
  stroke: string;
  background: string;
}

export const PANEL_STYLE: PanelStyle = {
  text: 'var(--let-text)',
  mutedText: 'var(--let-muted)',
  errorText: 'var(--let-error)',
  stroke: 'var(--let-stroke)',
  background: 'var(--let-bg)',
};

/** The shadow root's stylesheet. */
export const PANEL_CSS = `
:host {
  all: initial;
  --let-bg: #1c1c1f;
  --let-text: #ececf0;
  --let-muted: #9a9aa5;
  --let-error: #ff6b6b;
  --let-stroke: #3a3a42;
  --let-good: #4cc38a;
  --let-warn: #e5b64a;
}
@media (prefers-color-scheme: light) {
  :host {
    --let-bg: #ffffff;
    --let-text: #1c1c1f;
    --let-muted: #6a6a75;
    --let-error: #c62828;
    --let-stroke: #d4d4da;
    --let-good: #1e8a55;
    --let-warn: #9a6b00;
  }
}
* { box-sizing: border-box; }
.panel {
  font: 13px/1.4 system-ui, -apple-system, 'Segoe UI', sans-serif;
  color: var(--let-text);
}
pre, input, textarea, select { font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; }
button { font: inherit; color: var(--let-text); }
button:disabled { opacity: 0.5; cursor: default; }
`;
