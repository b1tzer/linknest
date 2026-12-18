/**
 * Mind Elixir 主题配置（浅色 / 深色）。
 *
 * 基于 Mind Elixir 内置 THEME / DARK_THEME，覆盖 cssVar 与 palette，
 * 与 Linknest 整体视觉（indigo 主色 + 中性色）保持一致。
 * 虚拟 root 已隐藏，root 相关变量保留默认即可。
 */

import { DARK_THEME, THEME } from 'mind-elixir'
import type { Theme, ThemeCssVar } from 'mind-elixir'

const lightCssVar: Partial<ThemeCssVar> = {
  '--bgcolor': 'transparent',
  '--color': '#334155',
  '--main-color': '#6366f1',
  '--main-bgcolor': '#eef2ff',
  '--main-border': '2px solid #c7d2fe',
  '--selected': '#6366f1',
  '--accent-color': '#6366f1',
  '--main-radius': '12px',
  '--topic-padding': '7px 12px',
  '--node-gap-x': '16px',
  '--node-gap-y': '10px',
  '--main-gap-x': '30px',
  '--main-gap-y': '22px',
  '--map-padding': '72px',
}

const darkCssVar: Partial<ThemeCssVar> = {
  '--bgcolor': 'transparent',
  '--color': '#cbd5e1',
  '--main-color': '#a5b4fc',
  '--main-bgcolor': '#312e81',
  '--main-border': '2px solid #4f46e5',
  '--selected': '#818cf8',
  '--accent-color': '#818cf8',
  '--main-radius': '12px',
  '--topic-padding': '7px 12px',
  '--node-gap-x': '16px',
  '--node-gap-y': '10px',
  '--main-gap-x': '30px',
  '--main-gap-y': '22px',
  '--map-padding': '72px',
}

function withCssVar(base: Theme, cssVar: Partial<ThemeCssVar>): Theme {
  return { ...base, cssVar: { ...base.cssVar, ...cssVar } }
}

export const LINKNEST_LIGHT_THEME: Theme = withCssVar(THEME, lightCssVar)
export const LINKNEST_DARK_THEME: Theme = withCssVar(DARK_THEME, darkCssVar)
