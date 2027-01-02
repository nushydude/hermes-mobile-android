/**
 * Returns the vertical offset to pass to `KeyboardAvoidingView` for screens
 * rendered inside the outer `<SafeAreaView>` in `App.tsx`.
 *
 * Because `<SafeAreaView>` applies top padding, child screens inside its
 * container receive a parent-relative `frame.y` of `0` while
 * `KeyboardAvoidingView` compares against screen-space keyboard coordinates.
 * Passing `insets.top` as `keyboardVerticalOffset` restores the screen-space
 * origin so the view pads by `imeBottom - insets.bottom` instead of
 * under-padding by `insets.top`. Do not pass this offset for `Modal`-hosted
 * sheets (`Sheet`, `SecureRequestModal`), which sit outside `<SafeAreaView>`.
 */
export function safeAreaKeyboardOffset(topInset: number): number {
  return Math.max(0, Number.isFinite(topInset) ? topInset : 0);
}
