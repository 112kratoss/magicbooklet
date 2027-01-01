/** Puts a file this page made into the person's downloads. */
export function saveFile(file: Blob, name: string): void {
  const url = URL.createObjectURL(file);
  const link = document.createElement('a');
  Object.assign(link, { href: url, download: name });
  document.body.append(link);
  link.click();
  link.remove();
  // The browser has taken it up by the next turn, but Safari only a little later.
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}
