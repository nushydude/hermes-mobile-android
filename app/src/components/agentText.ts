/** Replace characters that make later text appear in another order, so a command cannot hide a part. */
export const visibleText = (value: string) =>
  value.replace(/[\u202a-\u202e\u2066-\u2069]/g, "\ufffd");
