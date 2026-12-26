export function showQuestionCard(cardId: string): HTMLElement | null {
  const card = document.getElementById(cardId);
  card?.scrollIntoView({ block: 'nearest' });
  card?.querySelector<HTMLElement>('input, textarea')?.focus({ preventScroll: true });
  return card;
}
