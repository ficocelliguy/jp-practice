// Android's back gesture closes an open dialog instead of leaving the page.

export function closeOnBack(dialog: HTMLDialogElement): void {
  const id = dialog.id;
  // A reload keeps the entry of a dialog that was open; it's closed now.
  if (history.state?.dialog === id) history.replaceState(null, "");
  // Watching the attribute covers every opener; <dialog> fires no event when it opens.
  new MutationObserver(() => {
    if (dialog.open && history.state?.dialog !== id) history.pushState({ dialog: id }, "");
  }).observe(dialog, { attributes: true, attributeFilter: ["open"] });
  // Closed by its own button, a backdrop tap or Escape: drop the entry pushed on open.
  dialog.addEventListener("close", () => {
    if (history.state?.dialog === id) history.back();
  });
  // After a pop, the current entry belongs to an outer dialog or to the page.
  window.addEventListener("popstate", (e) => {
    if (dialog.open && (e.state as { dialog?: string } | null)?.dialog !== id) dialog.close();
  });
}
