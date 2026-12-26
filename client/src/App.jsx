import { AuthProvider, useAuth } from './context/AuthContext';
import AuthPage from './pages/AuthPage';
import ChatPage from './pages/ChatPage';
import { BrandMark } from './components/Icons';

function Root() {
  const { user, loading } = useAuth();
  if (loading) {
    return (
      <div className="auth-shell flex h-[100dvh] flex-col items-center justify-center gap-4 text-slate-400">
        <div className="animate-pulse">
          <BrandMark size="lg" />
        </div>
        <div className="flex items-center gap-2 text-xs font-medium tracking-wide text-slate-400">
          <span className="h-3.5 w-3.5 animate-spin rounded-full border-2 border-indigo-400/30 border-t-indigo-400" />
          Connecting to PulseChat...
        </div>
      </div>
    );
  }
  return user ? <ChatPage /> : <AuthPage />;
}

export default function App() {
  return (
    <AuthProvider>
      <Root />
    </AuthProvider>
  );
}
