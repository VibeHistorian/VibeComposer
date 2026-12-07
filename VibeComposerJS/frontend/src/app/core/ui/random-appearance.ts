import { JavaRandom } from '../music/java-random';
import { ARRANGED_PARTS } from '../music/part-role';
import { type AppearancePreferences } from './appearance';
import { appHeadingColor, colorLuminance, DEFAULT_UI_COLORS, themeColorTokens, type ThemeColors } from './theme';

export type AppearanceMode = 'dark' | 'light' | 'mid';

function hsl(hue: number, saturation: number, lightness: number): string {
  const chroma = (1 - Math.abs(2 * lightness - 1)) * saturation;
  const sector = ((hue % 360) + 360) % 360 / 60;
  const x = chroma * (1 - Math.abs(sector % 2 - 1));
  const channels = sector < 1 ? [chroma, x, 0] : sector < 2 ? [x, chroma, 0]
    : sector < 3 ? [0, chroma, x] : sector < 4 ? [0, x, chroma]
      : sector < 5 ? [x, 0, chroma] : [chroma, 0, x];
  return '#' + channels.map(channel => Math.round((channel + lightness - chroma / 2) * 255)
    .toString(16).padStart(2, '0')).join('');
}

function contrast(first: string, second: string): number {
  const a = colorLuminance(first), b = colorLuminance(second);
  return (Math.max(a, b) + .05) / (Math.min(a, b) + .05);
}

/** A separate seeded stream: appearance never consumes musical generation randomness. */
export function randomAppearance(current: AppearancePreferences, seed: bigint, mode: AppearanceMode): AppearancePreferences {
  const random = new JavaRandom(seed);
  const between = (min: number, max: number) => min + random.nextDouble() * (max - min);
  const light = mode === 'light';
  const mid = mode === 'mid';
  const darkText = light || mid;
  const hue = between(155, 225);
  const saturation = mid ? between(.015, .07) : random.nextDouble() < .25 ? between(.01, .08) : between(.15, .48);
  const panel = () => hsl(hue + between(-8, 8), saturation, mid ? between(.64, .71) : light ? between(.87, .95) : between(.07, .16));
  const palette = {
    background: hsl(hue, saturation * .6, mid ? between(.57, .64) : light ? between(.95, .99) : between(.025, .065)),
    surface: panel(), inspector: panel(), roleGroups: panel(),
    text: hsl(hue, between(.05, .2), darkText ? .045 : .975),
    border: hsl(hue, saturation, mid ? between(.26, .33) : light ? between(.56, .66) : between(.24, .34)),
    accent: hsl(hue + between(-8, 8), between(.5, .85), darkText ? .2 : .72),
  };
  let themeColors: ThemeColors = { ...palette, transportDock: palette.surface, appHeading: appHeadingColor(palette.surface) };
  // Check actual derived button, selected-group and panel surfaces as well as the base colors.
  const surfaces = (colors: ThemeColors) => Object.entries(themeColorTokens(colors, 0, 0, DEFAULT_UI_COLORS, mid))
    .filter(([key, value]) => key.startsWith('--surface-') && value.length === 7).map(([, value]) => value);
  // Move the accent toward the text until it is legible even on tinted buttons.
  for (let step = 0; step < 20; step++) {
    if (surfaces(themeColors).every(surface => contrast(themeColors.accent, surface) >= 3)
        && [themeColors.background, themeColors.surface, themeColors.inspector, themeColors.roleGroups]
          .every(surface => contrast(themeColors.accent, surface) >= 4.5)) break;
    themeColors = { ...themeColors,
      accent: hsl(hue, .65, darkText ? Math.max(.06, .2 - (step + 1) * .007) : Math.min(.96, .72 + (step + 1) * .012)) };
  }

  // Distribute five hues over the arc outside the theme family, then shuffle role assignments.
  // The 48° exclusion also covers the small hue variation between theme surfaces and accent.
  const roleBackground = mid && colorLuminance(palette.background) < colorLuminance(palette.surface)
    ? palette.background : palette.surface;
  const rolePalette = Array.from({ length: 5 }, (_, index) => {
    const roleHue = hue + 48 + (index + .5) * 264 / 5 + between(-5, 5);
    const roleSaturation = between(.55, .9);
    let lightness = mid ? between(.24, .37) : light ? between(.32, .46) : between(.55, .7);
    let color = hsl(roleHue, roleSaturation, lightness);
    for (let step = 0; step < 30 && contrast(color, roleBackground) < 3; step++) {
      lightness += darkText ? -.008 : .008;
      color = hsl(roleHue, roleSaturation, lightness);
    }
    return color;
  });
  for (let index = rolePalette.length - 1; index > 0; index--) {
    const other = random.nextInt(index + 1);
    [rolePalette[index], rolePalette[other]] = [rolePalette[other], rolePalette[index]];
  }
  const { themeTone, ...previous } = current;
  return {
    ...previous, ...(mid ? { themeTone: 'mid' as const } : {}), themeColors,
    colorAdjustments: current.resetAdjustments
      ? { brightness: 0, hueShift: 0, saturation: 0 }
      : { ...current.colorAdjustments },
    roleColors: Object.fromEntries(ARRANGED_PARTS.map((role, index) => [role, rolePalette[index]])) as AppearancePreferences['roleColors'],
  };
}
