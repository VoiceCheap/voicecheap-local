// Default Local palette. Preserve the upstream theme id for existing preferences.
import { GROVE_THEME, type ThemeColors, type ThemeDefinition } from './t3-palettes';
function colors(light: boolean): ThemeColors {
  const canvas = light ? '#f9faf9' : '#141918';
  const chrome = light ? '#eff3f1' : '#101413';
  const surface = light ? '#ffffff' : '#1c2422';
  const text = light ? '#17201f' : '#ecf3ef';
  const muted = light ? '#52605b' : '#a1afa9';
  const action = light ? '#07624f' : '#86e3bf';
  const border = light ? 'rgb(60 45 70 / 12%)' : 'rgb(236 225 240 / 9%)';
  const hover = light ? '#e6efea' : '#26322e';
  return {
    ...(light ? GROVE_THEME.colors : GROVE_THEME.variants!.dark!),
    canvas,
    chrome,
    toolbar: chrome,
    toolbarForeground: text,
    toolbarBorder: border,
    toolbarControl: surface,
    toolbarControlForeground: text,
    toolbarControlHover: hover,
    surface,
    surfaceRaised: light ? '#ffffff' : '#222d2a',
    surfaceOverlay: light ? '#ffffff' : '#222d2a',
    text,
    textMuted: muted,
    border,
    input: border,
    focus: action,
    accent: action,
    accentForeground: light ? '#ffffff' : '#1d2021',
    secondary: hover,
    secondaryForeground: text,
    muted: hover,
    mutedForeground: muted,
    placeholder: muted,
    secondaryLabel: muted,
    iconMuted: muted,
    error: light ? '#9d0006' : '#fb4934',
    errorForeground: light ? '#9d0006' : '#fb4934',
    errorSurface: surface,
    warning: light ? '#af3a03' : '#fabd2f',
    warningForeground: light ? '#af3a03' : '#fabd2f',
    warningSurface: surface,
    update: action,
    updateForeground: action,
    updateSurface: hover,
    accentSurface: hover,
    accentSurfaceForeground: text,
    messageSurface: surface,
    messageForeground: text,
    messageAction: action,
    messageActionForeground: light ? '#ffffff' : '#1d2021',
    messageActionHover: light ? '#014a3f' : '#67d5ad',
    codeBackground: chrome,
    codeForeground: text,
    sidebar: chrome,
    sidebarForeground: text,
    sidebarMutedForeground: muted,
    sidebarControlSurface: surface,
    sidebarRowHover: hover,
    sidebarRowActive: light ? '#d7e9e1' : '#283c35',
    sidebarRowSelected: surface,
    sidebarBorder: border,
    terminalBackground: canvas,
    terminalForeground: text,
    terminalCursor: action,
    terminalSelection: hover,
    terminalScrollbar: border,
    terminalScrollbarHover: muted,
  };
}
export const TAURI_THEME: ThemeDefinition = {
  id: 'heritage',
  label: 'VoiceCheap Local',
  appearance: 'dark',
  colors: colors(false),
  variants: { light: colors(true) },
  sidebarArtwork: false,
};
