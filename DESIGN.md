# Design System Specification — 英語認證大挑戰

## 1. Aesthetic Direction
- **Style**: `02` Precision Bento Grid × `03` Warm Editorial (精準便當格 × 溫潤社論)
- **Layout Pattern**: `L3` Modular Bento Grid (模組化便當格)
- **Mood**: 溫潤、清晰、專注、有秩序的教育競賽質感
- **Anti-AI-Slop Choices**:
  - 移除刺眼廉價紫藍漸層 Hero 與重複裝飾性英文小膠囊。
  - 移除 Emoji 雜亂充當 UI 圖示，統一改用一致筆觸 (`stroke-width: 1.8`) 的單色 SVG 圖示系統。
  - 減少「圓角卡片套圓角卡片」，改以細邊框 (`1px solid`)、留白與字級/字重層次區分資訊。
  - 所有分數、編號、計時器與統計數字皆使用 `font-variant-numeric: tabular-nums`。

## 2. Color Tokens
- `--bg-canvas`: `#F5F6F2` (溫潤米灰紙感畫布)
- `--bg-surface`: `#FFFFFF` (主卡片表面)
- `--bg-subtle`: `#EEF1EC` (次要控制列、Hover 與表頭底色)
- `--text-primary`: `#111827` (高對比墨黑主文字，對比度 > 15:1)
- `--text-secondary`: `#475569` (次要說明文字，對比度 > 7:1)
- `--text-muted`: `#64748B` (輔助標籤，對比度 > 4.6:1，符合 WCAG AA)
- `--border-default`: `#DDE2DC` (柔和細邊框)
- `--border-strong`: `#C5CCC3` (Hover / Focus 強化邊框)
- `--accent-primary`: `#0F5C4D` (深翠松綠：全站唯一主視覺強調色，護眼且具學術質感)
- `--accent-hover`: `#0B473B`
- `--accent-soft`: `#E6F2EF`
- `--accent-highlight`: `#C27803` (暖琥珀金：獎盃、連擊、重點標記)
- `--accent-highlight-soft`: `#FEF4E2`
- `--status-success`: `#15803D` / `--status-success-soft`: `#E8F7EE`
- `--status-danger`: `#B91C1C` / `--status-danger-soft`: `#FEECEC`
- `--team-a`: `#1D4ED8` / `--team-a-soft`: `#EFF6FF`
- `--team-b`: `#BE123C` / `--team-b-soft`: `#FFF1F2`

## 3. Typography
- **Heading & UI**: `'Plus Jakarta Sans', 'Noto Sans TC', system-ui, -apple-system, sans-serif`
- **Numbers / Timer / Code**: `'JetBrains Mono', ui-monospace, SFMono-Regular, monospace` + `tabular-nums`
- **Scale**:
  - Hero Title: `clamp(1.45rem, 2.8vw, 2rem)`, weight `800`, letter-spacing `-0.02em`
  - Question Prompt: `clamp(1.5rem, 3.6vw, 2.4rem)`, weight `800`, line-height `1.3`
  - Card Title: `1.05rem`, weight `700`
  - Body: `0.94rem`, line-height `1.6`
  - Caption / Meta: `0.8rem`, weight `600`

## 4. Spacing, Radius & Elevation
- **Spacing**: 4px 基準尺規 (`4, 8, 12, 16, 20, 24, 32px`)
- **Radius**: `--radius-sm: 8px` (input/badge), `--radius-md: 12px` (option/control), `--radius-lg: 18px` (card), `--radius-full: 9999px` (pill)
- **Elevation**: 以 `1px solid var(--border-default)` 為主，搭配雙層柔和陰影 (`0 1px 2px rgba(17,24,39,0.04), 0 8px 24px rgba(17,24,39,0.04)`)。

## 5. Interactive States & Accessibility
- 統一 `:focus-visible` 焦點環：`0 0 0 3px rgba(15, 92, 77, 0.22)`。
- 所有按鈕與卡片具備 `160ms cubic-bezier(0.16, 1, 0.3, 1)` 過渡與明確 `disabled` 樣式。
- 完備狀態：Default / Hover / Active / Disabled / Empty / Filtered-Empty / Error / Toast 回饋。
- 手機輸入框字體維持 `>= 16px` 防止 iOS 自動縮放；全站零水平捲軸。
