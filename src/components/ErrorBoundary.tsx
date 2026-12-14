import React, { Component, type ErrorInfo, type ReactNode } from 'react';
import { AlertTriangle, RotateCcw } from 'lucide-react';

interface ErrorBoundaryProps {
  children: ReactNode;
  fallbackTitle?: string;
  fallbackMessage?: string;
  compact?: boolean;
}

interface ErrorBoundaryState {
  hasError: boolean;
  errorMessage: string;
}

export class ErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  public state: ErrorBoundaryState = {
    hasError: false,
    errorMessage: '',
  };

  public static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return {
      hasError: true,
      errorMessage: error.message || 'Falha visual inesperada neste painel.',
    };
  }

  public componentDidCatch(error: Error, errorInfo: ErrorInfo): void {
    console.error('Erro capturado pelo ErrorBoundary:', error, errorInfo);
  }

  private handleReset = (): void => {
    this.setState({ hasError: false, errorMessage: '' });
  };

  public render(): ReactNode {
    if (this.state.hasError) {
      return (
        <div
          className={`flex flex-col items-center justify-center rounded-2xl border border-red-200 dark:border-red-900/60 bg-red-50/70 dark:bg-red-950/30 text-center ${
            this.props.compact ? 'p-4' : 'p-6'
          }`}
        >
          <AlertTriangle className="h-7 w-7 text-red-600 dark:text-red-400 mb-2" />
          <h4 className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">
            {this.props.fallbackTitle || 'Componente temporariamente indisponível'}
          </h4>
          <p className="mt-1 text-xs text-zinc-600 dark:text-zinc-400 max-w-sm">
            {this.props.fallbackMessage ||
              'Os controles principais da sua corrida continuam funcionando normalmente.'}
          </p>
          <button
            type="button"
            onClick={this.handleReset}
            className="mt-3 inline-flex items-center gap-2 rounded-xl bg-zinc-950 dark:bg-white px-4 py-2 text-xs font-semibold text-white dark:text-zinc-950 hover:opacity-90 transition-opacity whitespace-nowrap shrink-0"
          >
            <RotateCcw className="h-3.5 w-3.5" />
            Recarregar painel
          </button>
        </div>
      );
    }

    return this.props.children;
  }
}
