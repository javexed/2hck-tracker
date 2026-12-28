# 2hck-tracker


## Pages: the design system

Every new page, and every new part of a page, is built from the components in `web/src/ui` (`UiPageHeading`, `UiButton`,
`UiInput`, `UiSelect`, `UiSegmented`, `UiTag`, `UiNotice`, `UiCard`, `UiDialog`, `UiTabs`, `UiStat`, `UiMeter`, `UiEmpty`,
`ask()`, `toast()`). Read `web/src/ui/README.md` before changing a page: its eight rules (plain words, one main button,
44-pixel targets, always say what happened, ask before removing or sending, hide what does not apply, colour with a word,
keyboard and screen reader) apply to everything. Sizes and colours come from the tokens, never loose numbers or hex
colours. A new component gets a part on the `/design` page.

