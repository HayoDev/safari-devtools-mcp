/**
 * Reads key names such as "Enter" and "Control+A".
 */

/** Keys that are pressed by name rather than typed. */
const KEY_NAMES: Record<string, string> = {
  enter: 'Enter',
  return: 'Enter',
  tab: 'Tab',
  escape: 'Escape',
  esc: 'Escape',
  backspace: 'Backspace',
  delete: 'Delete',
  arrowup: 'ArrowUp',
  arrowdown: 'ArrowDown',
  arrowleft: 'ArrowLeft',
  arrowright: 'ArrowRight',
  home: 'Home',
  end: 'End',
  pageup: 'PageUp',
  pagedown: 'PageDown',
  space: 'Space',
};

const MODIFIERS: Record<string, string> = {
  control: 'ctrl',
  ctrl: 'ctrl',
  shift: 'shift',
  alt: 'alt',
  option: 'alt',
  meta: 'meta',
  command: 'meta',
  cmd: 'meta',
};

/** Splits a key or combination into its key and modifiers. */
export function parseKey(input: string): {key: string; modifiers: string[]} {
  const parts = input === '+' ? ['+'] : input.split('+');
  const main = parts.pop() ?? '';
  const modifiers = parts.map(p => {
    const modifier = MODIFIERS[p.toLowerCase()];
    if (!modifier) throw new Error(`Unknown modifier "${p}".`);
    return modifier;
  });
  const name = KEY_NAMES[main.toLowerCase()];
  if (!name && Array.from(main).length !== 1) {
    throw new Error(
      `Unsupported key "${main}". Use a single character or one of: ${Object.values(KEY_NAMES).join(', ')}.`,
    );
  }
  return {key: name ?? main, modifiers};
}
