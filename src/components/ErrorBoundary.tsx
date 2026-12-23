import React from 'react';
import { RotateCcw } from 'lucide-react';

interface Props {
  children: React.ReactNode;
  /** Shown in the message so it's clear which section failed. */
  label?: string;
}
interface State {
  error: Error | null;
}

/** Contains a crash to one section instead of blanking the whole app. */
export class ErrorBoundary extends React.Component<Props, State> {
  state: State = { error: null };

  static getDerivedStateFromError(error: Error): State {
    return { error };
  }

  componentDidCatch(error: Error, info: React.ErrorInfo) {
    console.error(`[KnightForge] ${this.props.label ?? 'View'} crashed:`, error, info.componentStack);
  }

  render() {
    if (!this.state.error) return this.props.children;
    const isChunkError =
      /dynamically imported module|Importing a module script failed|error loading dynamically imported module/i.test(
        this.state.error.message
      );
    const offline = isChunkError && !navigator.onLine;
    return (
      <div className="h-full w-full flex items-center justify-center p-8">
        <div className="max-w-md rounded-2xl bg-[#1f1e1a] border border-rose-500/30 p-6 text-center space-y-3">
          <h2 className="text-lg font-extrabold text-white">
            {offline ? 'You are offline' : `${this.props.label ?? 'This section'} hit a problem`}
          </h2>
          <p className="text-sm text-zinc-300">
            {offline
              ? 'This section has not been opened on this device yet. Connect once to load it. Sections you have already opened still work.'
              : isChunkError
              ? 'KnightForge was updated. Reload to get the latest version. Your saved progress is safe.'
              : 'Your saved progress is safe. You can retry this section, or switch tabs.'}
          </p>
          {!offline && <pre className="text-[11px] text-rose-300/80 bg-black/30 rounded-lg p-2 text-left overflow-auto max-h-24 whitespace-pre-wrap">
            {this.state.error.message}
          </pre>}
          <button
            onClick={() => (isChunkError ? window.location.reload() : this.setState({ error: null }))}
            className="px-4 py-2 rounded-xl bg-[#81b64c] hover:bg-[#8fc455] text-zinc-950 text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
          >
            <RotateCcw className="w-4 h-4" /> {isChunkError ? 'Reload app' : 'Retry'}
          </button>
        </div>
      </div>
    );
  }
}
