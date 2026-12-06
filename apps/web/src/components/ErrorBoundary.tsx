import { Component, type ReactNode } from 'react';
export class ErrorBoundary extends Component<{ children: ReactNode; label?: string }, { err?: Error }> {
  state: { err?: Error } = {};
  static getDerivedStateFromError(err: Error) { return { err }; }
  render() {
    if (!this.state.err) return this.props.children;
    return (
      <div className="m-6 rounded-lg border border-[#552e2b] bg-[#1d1413] p-4 text-sm">
        <div className="mb-1 font-medium text-bad">{this.props.label ?? 'Something went wrong'}</div>
        <div className="mb-3 text-xs text-muted">{this.state.err.message}. The match itself runs in the connector and is not affected.</div>
        <button className="rounded-md border border-line-strong px-3 py-1.5 text-xs hover:bg-raised" onClick={() => this.setState({ err: undefined })}>Try again</button>
      </div>
    );
  }
}
