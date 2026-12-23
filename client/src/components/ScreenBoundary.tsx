/**
 * One broken screen must not take the navigation with it (#193).
 *
 * React 19 unmounts the whole root when a render throws and nothing catches
 * it, so a single row the formatter could not read left a blank page -- and
 * the screen that could repair it was one of the blank ones. This sits around
 * `<main>` only: the menu stays, and going to another screen (or household)
 * is a fresh start rather than the same error again.
 *
 * A screen whose file could not be fetched (`lazyScreen.tsx`) is caught here
 * too, and is not a broken one: an update has replaced the file, or there is
 * no connection. It says that, and offers the two things that help.
 */

import { Component } from "react";
import type { ErrorInfo, ReactNode } from "react";
import { Problem } from "./bits";
import { ScreenNotLoaded } from "./lazyScreen";
import { Trans } from "@lingui/react/macro";

type Props = {
  /** Whatever names what is on screen. A new value clears a caught error. */
  resetKey: string;
  /** What to put the message in, where a card on its own would be adrift. */
  frame?: (message: ReactNode) => ReactNode;
  children: ReactNode;
};

type State = { error: unknown; resetKey: string };

export class ScreenBoundary extends Component<Props, State> {
  state: State = { error: null, resetKey: this.props.resetKey };

  static getDerivedStateFromError(error: unknown): Partial<State> {
    return { error: error ?? new Error("This screen failed to render.") };
  }

  static getDerivedStateFromProps(props: Props, state: State): Partial<State> | null {
    if (props.resetKey !== state.resetKey) return { error: null, resetKey: props.resetKey };
    return null;
  }

  componentDidCatch(error: unknown, info: ErrorInfo) {
    if (error instanceof ScreenNotLoaded) error.forget();
    console.error("A screen failed to render", error, info.componentStack);
  }

  render() {
    if (!this.state.error) return this.props.children;
    const message = this.message();
    return this.props.frame ? this.props.frame(message) : message;
  }

  private message() {
    const { error } = this.state;
    return (
      <div className="card">
        <h2>
          <Trans comment="Heading shown when a screen fails to draw; the menu still works">This screen could not be shown</Trans>
        </h2>
        {error instanceof ScreenNotLoaded ? (
          <>
            <p role="alert">
              <Trans>
                It could not be fetched. Either the app has been updated since you opened this page,
                and reloading brings the new version, or there is no connection.
              </Trans>
            </p>
            <div className="row">
              <button className="primary" onClick={() => window.location.reload()}>
                <Trans comment="Button: load the whole page again in the browser">Reload</Trans>
              </button>
              <button onClick={() => this.setState({ error: null })}>
                <Trans comment="Button on the app's menu and frame">Try again</Trans>
              </button>
            </div>
          </>
        ) : (
          <>
            <Problem error={error} />
            <p className="muted small">
              <Trans>The rest of the app still works. Pick another page from the menu.</Trans>
            </p>
          </>
        )}
      </div>
    );
  }
}
