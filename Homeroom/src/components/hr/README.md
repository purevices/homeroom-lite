# Component conventions

Read this before adding or changing a component. The agent reads it too.

## Rules

- One component per file, PascalCase, in this folder. `Button.tsx`, not `button-component.tsx`.
- Props are the API. No global state inside a primitive.
- Values come from `Homeroom/src/styles/tokens.css`. No raw hex, no arbitrary pixel values, no one-off font sizes.
- Every interactive component implements hover, focus-visible, active, disabled, and loading. Every data component implements empty, loading, and error.
- Variants are props (`variant="secondary"`, `size="sm"`), not new files. Need a third variant? Add it to the existing component.
- No new primitive if one exists. Check this list first.

## Primitives (start here, extend these)

Built so far: `Button`, `Switch`, `Card`, `Input`, `Segmented`, `EmptyState`, `Badge`. Create the others from the tokens the first time a screen needs one, then reuse it.

| Component            | Use for                     | Variants                                             |
| -------------------- | --------------------------- | ---------------------------------------------------- |
| `Button`             | any action                  | primary, secondary, ghost, quiet, danger; sm, md, lg |
| `Input`              | text, email, number, search | with label, helper, error                            |
| `Select`             | single choice from a list   | native on mobile                                     |
| `Checkbox`, `Switch` | boolean state               | switch only for immediate effect                     |
| `Card`               | grouped content on a border | no shadow, no nesting                                |
| `Dialog`             | blocking decision or form   | one primary action                                   |
| `Table`              | rows of records             | sortable header, empty and loading rows              |
| `Toast`              | confirmation of an action   | auto-dismiss, one at a time                          |
| `EmptyState`         | zero data                   | heading, one line, one action                        |
| `Badge`              | LIVE tag, counts, labels    | live, count, neutral; never interactive              |

## Naming

- Files: `PascalCase.tsx`. Styles: `PascalCase.module.css` next to the component, then `node Homeroom/dev/css-types.mjs` to type its class names.
- Props: `isLoading`, `isDisabled`, `onSelect`. Booleans start with `is` or `has`.
- Slots: `children` for the main content, named props (`icon`, `actions`) for the rest.

## Before you commit a component

Review it against the project file (`/impeccable audit` works well). Tokens only, all states present, fits the window, focus ring visible.
