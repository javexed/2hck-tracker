# The tracker's design system

Every page is built from the components in this folder. Each is shown live, with what it is for
and how to write it, on the **Design system** page of the app (`/design`, in the menu of those who administer).

## Rules

1. **Say it plainly.** Short everyday words a twelve-year-old reads without help. A button says what it does.
2. **One main thing per page.** One primary button; the rest are soft or links.
3. **Big enough to tap.** Anything tapped is at least `--target` high. A page works at 360 pixels wide first.
4. **Show what happened.** `toast('Saved.')` when it worked, a `UiNotice` for a problem, `busy` on the button while waiting.
5. **Ask before what cannot be undone.** `await ask({ title, body, yes, danger })`, never the browser's `confirm()`.
6. **Hide what does not apply.** No greyed-out controls, no helper paragraphs.
7. **Colour means something**, and never stands alone: a word or a mark goes with it.
8. **Works without sight or a mouse.** Every control has a label; focus can be seen; the keyboard reaches everything.

## Using it

```ts
import { UiButton, UiInput, UiNotice, ask, toast } from '../ui'
```

| For | Use |
| --- | --- |
| The top of a page | `UiPageHeading` |
| Something to press | `UiButton` (`primary`, `soft`, `link`, `danger`; `to` makes it a link) |
| Something to type or pick | `UiInput`, `UiTextarea`, `UiSelect`, `UiCheck` (or `UiField` around another control) |
| Two to four choices on a line | `UiSegmented` |
| A word beside a title | `UiTag` |
| Something to read before going on | `UiNotice` |
| "It worked" | `toast()` |
| One thing in a list | `UiCard` |
| "Are you sure?" | `ask()` |
| A short form over the page | `UiDialog` |
| Parts of one page | `UiTabs` |
| A number, or how far along | `UiStat` (in `.ui-stats`), `UiMeter` |
| A list with nothing in it | `UiEmpty` |

Sizes, spaces and colours come from `tokens.css` (`--space-1` … `--space-6`, `--radius`, `--ok`, `--warn`, …) and the
theme colours in `style.css` (`--bg`, `--card`, `--text`, `--quiet`, `--line`, `--accent`, `--problem`): no loose numbers
or hex colours in a page. A section's colour is `var(--section)` inside an element with `data-section="cubs"`.

## Adding to it

A new component goes here when a second page needs the same thing. It gets a line in the table above, a part on the
`/design` page with what it is for and an example, a label for screen readers, and a look at 360 pixels wide in both themes.

Every page uses the components (moved over on 2026-12-28). A few purpose-built controls keep their own classes in
`style.css`: the Going / Maybe / Not going buttons (`.choice`), the month grid's arrows (`.icon-button`), the tick
circles on a badge page, and a patrol's name typed in place. Fields side by side go in `.ui-row`.
