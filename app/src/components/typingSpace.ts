/** While the owner types in less space than this, at the normal text size, the messages need it more. */
const LOW_SPACE = 420;

/** Whether the keyboard leaves little of the window. All three are measured in the same unit. */
export const typesInLittleSpace = (window: number, keyboard: number, fontScale: number) =>
  keyboard > 0 && window - keyboard < LOW_SPACE * fontScale;
