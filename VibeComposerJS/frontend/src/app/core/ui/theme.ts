export const THEME_COLORS = [
  { key: 'background', label: 'Background' },
  { key: 'surface', label: 'Surface' },
  { key: 'appHeading', label: 'App Heading' },
  { key: 'inspector', label: 'Inspector background' },
  { key: 'transportDock', label: 'Transport dock' },
  { key: 'roleGroups', label: 'Role groups background' },
  { key: 'text', label: 'Text' },
  { key: 'border', label: 'Border' },
  { key: 'accent', label: 'Accent' },
] as const;
export type ThemeColor = typeof THEME_COLORS[number]['key'];
export type ThemeColors = Readonly<Record<ThemeColor, string>>;

/** A subtle surface contrast, following the panel's dark or light palette. */
export function appHeadingColor(surface: string): string {
  const rgb = [1, 3, 5].map(offset => parseInt(surface.slice(offset, offset + 2), 16));
  const linear = rgb.map(value => value / 255).map(value => value <= .04045 ? value / 12.92 : ((value + .055) / 1.055) ** 2.4);
  const target = linear[0] * .2126 + linear[1] * .7152 + linear[2] * .0722 > .5 ? 0 : 255;
  return '#' + rgb.map(value => Math.round(value * .94 + target * .06).toString(16).padStart(2, '0')).join('');
}

export const DEFAULT_THEME_COLORS: ThemeColors = {
  background: '#161919', surface: '#222a2f',
  appHeading: '#203d4b',
  inspector: '#2c3033', transportDock: '#25292c', roleGroups: '#313535',
  text: '#ffffff', border: '#6983a4', accent: '#3ee3fa',
};

export const DEFAULT_UI_COLORS = {
  '--compose-accent': '#f2b544',
  '--generation-symbol-color': '#102a2a',
  '--mix-boost-accent': '#d22827',
  '--mix-mute-active': '#ffff32',
  '--mix-solo-active': '#91ff28',
  '--parameter-timing': '#70839c',
  '--parameter-rhythm': '#418c91',
  '--parameter-pitch': '#7e70a6',
  '--parameter-shape': '#a47659',
  '--parameter-dynamics': '#858f50',
  '--parameter-structure': '#5b819d',
  '--parameter-other': '#6a7b8c',
  '--color-danger': '#ff9fb5',
  '--color-danger-bright': '#ffb8c8',
  '--color-warning': '#ffc66b',
} as const;
export type UiColors = Readonly<Record<keyof typeof DEFAULT_UI_COLORS, string>>;

export function colorLuminance(color: string): number {
  const [red, green, blue] = [1, 3, 5].map(offset => parseInt(color.slice(offset, offset + 2), 16) / 255)
    .map(value => value <= .04045 ? value / 12.92 : ((value + .055) / 1.055) ** 2.4);
  return red * .2126 + green * .7152 + blue * .0722;
}

/** Derive concrete colors so CSS, Canvas and Pixi share the same palette. */
export function themeColorTokens(colors: ThemeColors, scoreRowBrightness = 0, scoreGridBrightness = 0,
  uiColors: UiColors = DEFAULT_UI_COLORS, midTone = false): Readonly<Record<string, string>> {
  const mix = (from: string, to: string, amount: number): string => '#' + [1, 3, 5].map(offset =>
    Math.round(parseInt(from.slice(offset, offset + 2), 16) * (1 - amount)
      + parseInt(to.slice(offset, offset + 2), 16) * amount).toString(16).padStart(2, '0')).join('');
  const { background, surface, inspector, roleGroups, text, border, accent } = colors;
  const danger = uiColors['--color-danger'], warning = uiColors['--color-warning'];
  const shaded = (amount: number) => mix(surface, border, amount);
  const lift = (color: string, amount: number) => mix(color, '#ffffff', amount);
  const raised = (amount: number) => midTone ? lift(surface, amount) : shaded(amount);
  const tinted = (amount: number) => midTone
    ? mix(lift(surface, .35 + amount * .9), accent, .08)
    : mix(surface, accent, amount);
  const muted = (amount: number) => mix(text, surface, amount);
  const loopBackgrounds = [background, surface, raised(.18)].map(colorLuminance);
  const loopContrast = (color: string): number => {
    const light = colorLuminance(color);
    return Math.min(...loopBackgrounds.map(other => (Math.max(light, other) + .05) / (Math.min(light, other) + .05)));
  };
  const inverseBackground = '#' + [1, 3, 5].map(offset =>
    (255 - parseInt(background.slice(offset, offset + 2), 16)).toString(16).padStart(2, '0')).join('');
  // Keep the starting hue wherever readable.
  const loopColor = midTone ? accent : '#ffe16a';
  let loopAccent = loopColor;
  for (const target of [inverseBackground, text]) {
    for (let step = 1; step <= 100 && loopContrast(loopAccent) < 4.5; step++) {
      const candidate = mix(loopColor, target, step / 100);
      if (loopContrast(candidate) > loopContrast(loopAccent)) loopAccent = candidate;
    }
  }
  const tokens: Record<string, string> = {
    ...uiColors,
    '--surface-canvas': background, '--surface-app-heading': colors.appHeading,
    '--surface-transport-dock': colors.transportDock,
    '--surface-inspector': inspector, '--surface-role-group': roleGroups,
    '--surface-role-group-selected': midTone ? lift(roleGroups, .22) : mix(roleGroups, background, .3),
    '--surface-input': midTone ? raised(.5) : mix(background, surface, .65), '--surface-base': surface,
    '--surface-low': raised(.18), '--surface-card': raised(.35),
    '--surface-button': tinted(.23), '--surface-button-hover': tinted(.35),
    '--surface-hover': tinted(.2), '--surface-accent': tinted(.15), '--surface-accent-hover': tinted(.25),
    '--surface-score': mix(background, surface, .6), '--surface-glass': surface + 'f5',
    '--surface-blue': tinted(.12), '--surface-violet': mix(surface, '#a49ac9', .18),
    '--surface-warm': mix(surface, warning, .16), '--surface-danger': mix(surface, danger, .16),
    '--text-primary': text, '--text-strong': muted(.1), '--text-secondary': muted(midTone ? .16 : .28),
    '--text-muted': muted(midTone ? .23 : .44), '--text-subtle': muted(midTone ? .34 : .52),
    '--text-faint': muted(midTone ? .45 : .6), '--text-disabled': muted(.7),
    '--border-subtle': mix(surface, border, .3), '--border-default': mix(surface, border, .65),
    '--border-strong': border, '--border-contrast': mix(border, text, .18),
    '--border-focus': accent, '--border-accent': mix(surface, accent, .5),
    '--border-danger': mix(border, danger, .4), '--border-blue': mix(border, accent, .2),
    '--border-violet': mix(border, '#a49ac9', .4), '--border-warm': mix(border, warning, .4),
    '--border-grid': mix(surface, border, .6),
    '--grid-subdivision': shaded(.15), '--grid-step': shaded(.08), '--grid-eighth': shaded(.3),
    '--grid-beat': shaded(.8), '--grid-measure': mix(border, text, .2),
    '--score-row-odd': mix(background, surface, .8), '--score-row-even': surface,
    '--score-pitch-a': mix(background, surface, .75), '--score-pitch-b': mix(background, surface, .9),
    '--score-pitch-band': border + '0d', '--score-out-of-scale': mix(background, surface, .15),
    '--score-in-scale': midTone ? lift(surface, .1) : mix(surface, text, .05),
    '--accent-primary': accent, '--accent-hover': mix(accent, text, .4),
    '--accent-shadow': accent + '26', '--accent-glow': accent + '80', '--accent-outline': accent + '2e',
    '--ambient-glow': accent + '0a',
    '--pitch-glide-color': mix(uiColors['--parameter-pitch'], text, .48),
    '--volume-glide-color': mix(uiColors['--parameter-dynamics'], text, .48),
    '--loop-accent': loopAccent, '--loop-line': mix(loopAccent, surface, .2),
    '--loop-surface': loopAccent + '1f', '--loop-outline': loopAccent + '33',
  };
  for (const [name, color] of Object.entries(uiColors)) {
    if (name.startsWith('--parameter-')) tokens[name] = mix(color, text, .3);
  }
  for (const [name, color] of Object.entries(tokens)) {
    const isGrid = name.startsWith('--grid-');
    const scale = isGrid ? 0.5 * (1 + scoreGridBrightness / 100)
      : name.startsWith('--score-') ? 1 + scoreRowBrightness / 100 : 1;
    if (scale === 1) continue;
    tokens[name] = '#' + [1, 3, 5].map(offset => Math.max(0, Math.min(255,
      Math.round(parseInt(color.slice(offset, offset + 2), 16) * scale)))
      .toString(16).padStart(2, '0')).join('') + color.slice(7);
  }
  // Grid colors are blended over score rows. Soften their final contrast on
  // brighter surfaces; leave dark themes at their established appearance.
  const luminance = colorLuminance(surface);
  const softening = .97 * Math.sqrt(Math.max(0, Math.min(1, (luminance - .08) / .55)));
  if (softening > 0) {
    for (const name of Object.keys(tokens).filter(name => name.startsWith('--grid-'))) {
      tokens[name] = mix(surface, tokens[name], 1 - softening);
    }
  }
  return tokens;
}
