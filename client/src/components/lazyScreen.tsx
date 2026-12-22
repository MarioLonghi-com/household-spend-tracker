/**
 * A screen fetched the first time somebody opens it.
 *
 * Every screen was in the one bundle each page load pays for, most of them
 * for screens most visits never open. Each is a file of its own now, and a
 * deploy replaces those files: a page left open since before it asks for one
 * that has gone. `React.lazy` remembers a failure for as long as the page
 * lives, so going away and coming back would show it again. Here a failure is
 * a `ScreenNotLoaded`, which `ScreenBoundary` words and offers a way out of,
 * and which it tells to `forget`, so the next visit asks again.
 */

import { lazy, type ComponentType } from "react";

export class ScreenNotLoaded extends Error {
  constructor(
    cause: unknown,
    /** Ask for the file again the next time the screen is shown. */
    readonly forget: () => void,
  ) {
    super("A screen's file could not be fetched.", { cause });
    this.name = "ScreenNotLoaded";
  }
}

export function lazyScreen<Props extends object>(
  load: () => Promise<ComponentType<Props>>,
): ComponentType<Props> {
  const fresh = () =>
    lazy(() =>
      load().then(
        (screen) => ({ default: screen }),
        (cause: unknown) => {
          throw new ScreenNotLoaded(cause, () => {
            Current = fresh();
          });
        },
      ),
    );
  let Current = fresh();
  return function LazyScreen(props: Props) {
    return <Current {...props} />;
  };
}
