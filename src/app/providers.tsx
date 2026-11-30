import { createContext, useContext, useState, type ReactNode } from "react";

type ToastContextValue = {
  showError: (message: string) => void;
  error: string | null;
};

const ToastContext = createContext<ToastContextValue>({
  showError: () => undefined,
  error: null,
});

export function Providers({ children }: { children: ReactNode }) {
  const [error, setError] = useState<string | null>(null);

  const showError = (message: string) => {
    setError(message);
    window.setTimeout(() => setError(null), 5000);
  };

  return (
    <ToastContext.Provider value={{ showError, error }}>
      {children}
      {error && (
        <div className="fixed bottom-5 right-5 z-50 max-w-sm rounded-lg bg-[var(--danger)] px-4 py-3 text-sm text-white shadow-lg">
          {error}
        </div>
      )}
    </ToastContext.Provider>
  );
}

export function useToast() {
  return useContext(ToastContext);
}
