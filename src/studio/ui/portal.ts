/**
 * Where Studio's floating panels and dialogs are portalled: the body, or — while a lesson's
 * practice workspace is open — the practice layer, so they stack above the practice Studio
 * instead of behind it (the layer sits over the person's own Studio).
 */
export function portalTarget(): HTMLElement {
  const practice = document.querySelector<HTMLElement>('[data-practice="true"]:not([aria-hidden="true"])');
  return practice ?? document.body;
}
