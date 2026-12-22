// Chart colours come from the CSS tokens in styles.css, so light and dark mode each get their own validated steps.
// SVG presentation attributes can't take var(), so the values are read at draw time.

export const read = (name: string) => getComputedStyle(document.documentElement).getPropertyValue(name).trim();

export const color = {
  get sel() { return read("--sel"); },
  get cmp() { return read("--cmp"); },
  get ref() { return read("--ref"); },
  get text() { return read("--text"); },
  get muted() { return read("--muted"); },
  get grid() { return read("--grid"); },
  get border() { return read("--border"); },
  get surface() { return read("--surface"); },
  get band() { return read("--band"); },
  get male() { return read("--male"); },
  get female() { return read("--female"); },
  get nodata() { return read("--nodata"); },
  get ramp() { return [1, 2, 3, 4, 5].map((i) => read(`--q${i}`)); },
};
