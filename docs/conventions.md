# Conventions

## Shared code

`shared/` is a workspace package whose exports point at its TypeScript source, so the server (Node type
stripping), the Angular build and both type checkers all read the same files with no build step in between;
adding `shared/src/thing.ts` makes `@fasterism/shared/thing` importable on both sides. Only `npm start`
uses compiled output (`--conditions=compiled` selects `shared/dist`). Rules for code in `shared/src`:

- erasable TypeScript only (no enums, no constructor parameter properties), relative imports spelled with
  `.ts`;
- no Node and no DOM APIs: it is compiled without either set of types, so a slip fails `npm run build`.

## No `any`

Never write `any`. Data from outside the type system (`JSON.parse`, request bodies, files, `fetch` responses)
is `unknown` until a validator from `shared/src/validator.ts` narrows it. Declare the validator and derive the
type from it:

```ts
export const isHealth = isObject({ ok: isBoolean, uptimeSeconds: isNumber });
export type Health = ValidatedType<typeof isHealth>;

const data: unknown = await response.json();
if (isHealth(data)) data.uptimeSeconds;          // narrowed
assertValid(isHealth, data, "health");           // or: throws ValidationError listing every problem
```

Saved workflows are `.workflow` files (JSON); `server/src/workflowfile.ts` loads and saves them, and both
directions go through `isWorkflow`, which checks the shape and the cross-references.

## Event handlers in templates

Angular prevents the default of an event whose handler expression comes to `false`. A handler in a template
(or a `host` listener) is therefore a call that returns nothing, never an assignment or a condition:
`(pointerdown)="held = $event.target === box"` and `(click)="a && b && go()"` come to `false` whenever the
condition fails, and that event then does nothing it would have done (a press puts no caret in a text box, and
the `mousedown` after it is never sent; a click ticks no checkbox and follows no link). This was how every
press and click in a modal dialog was cancelled. Put the logic in a method of the component, returning `void`.
