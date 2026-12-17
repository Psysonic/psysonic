/** Publish the indexed snapshot without waiting for exclusive disk maintenance. */
export async function showCardsThenReconcile<T>(
  readCards: () => Promise<T>,
  reconcile: () => Promise<void>,
  showCards: (cards: T) => void,
  isCurrent: () => boolean,
): Promise<void> {
  let published = false;
  try {
    const first = await readCards();
    if (!isCurrent()) return;
    showCards(first);
    published = true;
  } catch {
    // Reconciliation can repair the index even if the first read failed.
  }
  if (!isCurrent()) return;
  try {
    await reconcile();
    if (!isCurrent()) return;
    const refreshed = await readCards();
    if (isCurrent()) showCards(refreshed);
  } catch (error) {
    // Keep the usable indexed snapshot if the background refresh fails.
    if (!published) throw error;
  }
}
