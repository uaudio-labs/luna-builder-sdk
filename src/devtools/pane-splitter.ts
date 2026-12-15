/**
 * A draggable splitter between two stacked panes of the dev tools (Console: reply / engine
 * output; Files: result / shell). Ported from LUNA Play Web's Engine Tools.
 */

/** Neither pane can be squeezed below this share of the height they split. */
const SHARE_MIN = 0.1;
const SHARE_MAX = 0.9;
/** How far one ↑/↓ press moves the splitter. */
const SHARE_STEP = 0.05;

export interface PaneSplitterOptions {
  /** What the two panes are, for the separator's accessible name and tooltip. */
  label: string;
  /** The grip's color while focused or dragged, and at rest. */
  activeColor: string;
  idleColor: string;
  /** The top pane's starting share. */
  initialShare?: number;
}

/**
 * A splitter to place between `top` and `bottom`, two flex children of the
 * same column. It owns their flex: both get a zero basis, so their grow
 * factors are their shares of the height the column leaves them, and dragging
 * sets the top pane's share while the bottom takes the rest. Anything else
 * between them (a section header) keeps its own size, and the panes' own
 * min-heights still apply. ↑/↓ nudge it while focused; double-click resets it.
 */
export function buildPaneSplitter(top: HTMLElement, bottom: HTMLElement, options: PaneSplitterOptions): HTMLDivElement {
  const { label, activeColor, idleColor } = options;
  const initialShare = options.initialShare ?? 0.5;
  let share = initialShare;
  const setShare = (next: number): void => {
    share = Math.max(SHARE_MIN, Math.min(SHARE_MAX, next));
    top.style.flex = `${share} 1 0`;
    bottom.style.flex = `${1 - share} 1 0`;
  };

  const splitter = document.createElement('div');
  splitter.tabIndex = 0;
  splitter.setAttribute('role', 'separator');
  splitter.setAttribute('aria-orientation', 'horizontal');
  splitter.setAttribute('aria-label', `Resize the ${label} panes`);
  splitter.title = `Drag, or use ↑/↓, to resize the ${label} panes; double-click to reset`;
  splitter.setAttribute('style', [
    'flex:0 0 auto', 'height:10px', 'margin:-6px 0', 'cursor:row-resize', 'touch-action:none',
    'display:flex', 'align-items:center', 'justify-content:center', 'outline:none',
  ].join(';'));
  const grip = document.createElement('div');
  grip.setAttribute('style', `width:40px;height:3px;border-radius:2px;background:${idleColor};`);
  splitter.append(grip);
  splitter.addEventListener('focus', () => { grip.style.background = activeColor; });
  splitter.addEventListener('blur', () => { grip.style.background = idleColor; });

  splitter.addEventListener('pointerdown', (e) => {
    if (e.button !== 0) return;
    e.preventDefault();
    // Measured once per drag: the panes' combined height is what is shared,
    // and the drag moves from where the pointer went down, so it doesn't jump.
    const startY = e.clientY;
    const startTop = top.offsetHeight;
    const shared = top.offsetHeight + bottom.offsetHeight;
    const move = (m: PointerEvent): void => { setShare((startTop + m.clientY - startY) / shared); };
    const end = (): void => {
      splitter.removeEventListener('pointermove', move);
      splitter.removeEventListener('lostpointercapture', end);
      if (document.activeElement !== splitter) grip.style.background = idleColor;
    };
    grip.style.background = activeColor;
    splitter.setPointerCapture(e.pointerId);
    splitter.addEventListener('pointermove', move);
    // Fires on pointerup and pointercancel alike, once capture is released.
    splitter.addEventListener('lostpointercapture', end);
  });
  splitter.addEventListener('keydown', (e) => {
    if (e.key !== 'ArrowUp' && e.key !== 'ArrowDown') return;
    e.preventDefault();
    setShare(share + (e.key === 'ArrowUp' ? -SHARE_STEP : SHARE_STEP));
  });
  splitter.addEventListener('dblclick', () => { setShare(initialShare); });

  setShare(initialShare);
  return splitter;
}
