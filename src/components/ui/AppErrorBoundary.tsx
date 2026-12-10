import React from 'react';

interface AppErrorBoundaryState {
  hasError: boolean;
  message: string;
}

export class AppErrorBoundary extends React.Component<
  { children: React.ReactNode },
  AppErrorBoundaryState
> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { hasError: false, message: '' };
  }

  static getDerivedStateFromError(error: Error): AppErrorBoundaryState {
    return {
      hasError: true,
      message: error?.message || 'An unexpected application error occurred.',
    };
  }

  componentDidCatch(error: Error): void {
    console.error('Studio ErrorBoundary caught:', error);
  }

  render(): React.ReactNode {
    if (this.state.hasError) {
      let friendly = 'Something went wrong while rendering CuriousPsychTy Studio.';
      if (/quota exceeded|resource-exhausted/i.test(this.state.message)) {
        friendly =
          'Cloud Firestore daily free-tier quota was reached. Local offline changes remain safe and quota resets at midnight Pacific.';
      } else if (/permission[-_\s]?denied|insufficient permissions/i.test(this.state.message)) {
        friendly =
          'Cloud sync permission was denied for this account session. Please sign in again with a verified Google account.';
      }
      return (
        <div className="min-h-screen bg-[#050505] text-white flex items-center justify-center p-6">
          <div className="max-w-md w-full rounded-2xl border border-white/15 bg-[#0B0B0E] p-6 space-y-4">
            <h1 className="text-base font-semibold text-white">CuriousPsychTy Studio</h1>
            <p className="text-xs text-zinc-300 leading-relaxed">{friendly}</p>
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="px-4 py-2 rounded-lg bg-white text-black text-xs font-semibold hover:bg-zinc-200 transition-colors"
            >
              Reload Studio
            </button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}
