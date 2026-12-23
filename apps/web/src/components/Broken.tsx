import { Component, type ReactNode } from "react";

/**
 * Stands in for a page that failed: usually one whose code couldn't be loaded,
 * because the connection dropped or a new version went out. Loading again fixes both.
 */
export class Broken extends Component<{ children: ReactNode }, { broken: boolean }> {
  override state = { broken: false };
  static getDerivedStateFromError() {
    return { broken: true };
  }
  override render() {
    if (!this.state.broken) return this.props.children;
    return (
      <main className="shell-main stack">
        <h1>This page didn't load</h1>
        <p>
          The connection may have dropped, or Carepot was just updated. Nothing in the family's pot has
          changed.
        </p>
        <div className="row">
          <button type="button" className="btn" onClick={() => location.reload()}>
            Load it again
          </button>
          <a className="btn secondary" href="/">
            Carepot's first page
          </a>
        </div>
      </main>
    );
  }
}
