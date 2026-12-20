/**
 * Copies text. Where the Clipboard API is missing (pages without HTTPS, older in-app browsers) or refused, the old way:
 * select it in a hidden field and copy the selection. `container`: the open <dialog>, as nothing outside it can be
 * selected. false: the browser allows neither.
 */
export const copyText = async (text: string, container: HTMLElement = document.body): Promise<boolean> => {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    const focused = document.activeElement;
    const field = document.createElement('textarea');
    field.value = text;
    field.readOnly = true;
    field.className = 'copy-field';
    container.append(field);
    field.select();
    let copied = false;
    try {
      copied = document.execCommand('copy');
    } catch {
      // Not allowed: the caller says so.
    }
    field.remove();
    if (focused instanceof HTMLElement) focused.focus();
    return copied;
  }
};
