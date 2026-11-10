export function navigateBackOrFallback(
  canGoBack: boolean,
  back: () => void,
  fallback: () => void,
): void {
  if (canGoBack) {
    back();
    return;
  }
  fallback();
}
