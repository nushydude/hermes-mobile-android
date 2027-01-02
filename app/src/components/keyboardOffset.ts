/**
 * Returns the vertical offset to pass to `KeyboardAvoidingView` for screens
 * rendered inside `<SafeAreaView>` -> `<AppLockCover>` (`CoveredView`).
 *
 * Because `CoveredView` sits at `y = insets.top`, child screens receive a
 * parent-relative `frame.y` of `0` while `KeyboardAvoidingView` compares
 * against screen-space keyboard coordinates. Passing `insets.top` as
 * `keyboardVerticalOffset` restores the screen-space origin so the view pads
 * by `imeBottom - insets.bottom` instead of under-padding by `insets.top`.
 */
export function safeAreaKeyboardOffset(topInset: number): number {
  return Math.max(0, Number.isFinite(topInset) ? topInset : 0);
}
