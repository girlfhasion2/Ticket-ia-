import React, { useState } from 'react';
import { useAuth } from '../src/contexts/AuthContext';
import { supabase, supabaseReady } from '../src/lib/supabase';
import { Receipt, Mail, Lock, LogIn, UserPlus, AlertCircle, CheckCircle2, RefreshCw, KeyRound } from 'lucide-react';

const Auth: React.FC = () => {
  const { signIn, signUp, signInWithGoogle, isConfigured } = useAuth();
  const [googleBusy, setGoogleBusy] = useState(false);
  const [mode, setMode] = useState<'login' | 'register' | 'forgot'>('login');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const switchMode = (nextMode: 'login' | 'register' | 'forgot') => {
    setMode(nextMode);
    setError(null);
    setNotice(null);
  };

  const toggleMode = () => {
    switchMode(mode === 'login' ? 'register' : 'login');
  };

  const handleGoogle = async () => {
    setError(null);
    setNotice(null);
    setGoogleBusy(true);
    try {
      const { error: googleError } = await signInWithGoogle();
      if (googleError) {
        setError(
          googleError.message?.includes('provider is not enabled')
            ? 'El acceso con Google aún no está activado en el servidor.'
            : googleError.message || 'No se pudo iniciar sesión con Google.'
        );
        setGoogleBusy(false);
      }
      // Si no hay error, el navegador se va a Google y la pagina se recarga al volver.
    } catch (err: any) {
      setError(err?.message || 'No se pudo iniciar sesión con Google.');
      setGoogleBusy(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setNotice(null);

    if (mode === 'forgot') {
      const trimmedEmail = email.trim();
      if (!trimmedEmail) {
        setError('Introduce tu email.');
        return;
      }

      setSubmitting(true);
      try {
        await supabaseReady;
        const { error: resetError } = await supabase.auth.resetPasswordForEmail(
          trimmedEmail,
          {
            redirectTo: window.location.origin + '/reset-password',
          }
        );
        if (resetError) {
          setError(resetError.message);
        } else {
          setNotice('Te hemos enviado un enlace de recuperación. Revisa tu email.');
        }
      } catch (err: any) {
        setError(err?.message || 'Ha ocurrido un error inesperado.');
      } finally {
        setSubmitting(false);
      }
      return;
    }

    if (!email.trim() || !password) {
      setError('Introduce tu email y contraseña.');
      return;
    }

    if (mode === 'register' && password.length < 6) {
      setError('La contraseña debe tener al menos 6 caracteres.');
      return;
    }

    setSubmitting(true);
    try {
      if (mode === 'login') {
        const { error: signInError } = await signIn(email, password);
        if (signInError) {
          setError(
            signInError.message === 'Invalid login credentials'
              ? 'Email o contraseña incorrectos.'
              : signInError.message
          );
        }
      } else {
        const { error: signUpError, needsEmailConfirmation } = await signUp(
          email,
          password
        );
        if (signUpError) {
          setError(signUpError.message);
        } else if (needsEmailConfirmation) {
          setNotice(
            'Cuenta creada. Revisa tu bandeja de entrada para confirmar tu correo antes de iniciar sesión.'
          );
          setMode('login');
        }
      }
    } catch (err: any) {
      setError(err?.message || 'Ha ocurrido un error inesperado.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="min-h-full bg-gray-50 flex flex-col justify-center px-6 py-10">
      <div className="w-full max-w-sm mx-auto space-y-6">
        <div className="text-center space-y-3">
          <div className="w-16 h-16 bg-indigo-600 text-white rounded-3xl flex items-center justify-center mx-auto shadow-lg shadow-indigo-200">
            <Receipt size={32} />
          </div>
          <div>
            <h1 className="text-2xl font-black text-gray-900 tracking-tight">
              TicketSplit AI
            </h1>
            <p className="text-sm text-gray-500 mt-1">
              {mode === 'login'
                ? 'Inicia sesión para acceder a tus tickets en la nube'
                : mode === 'register'
                ? 'Crea una cuenta para guardar y repartir tus tickets'
                : 'Recupera el acceso a tu cuenta con tu email'}
            </p>
          </div>
        </div>

        {!isConfigured && (
          <div className="p-4 bg-amber-50 border border-amber-200 rounded-2xl flex items-start gap-3 text-amber-900 text-xs leading-relaxed">
            <AlertCircle size={18} className="text-amber-600 shrink-0 mt-0.5" />
            <span>
              Configura <code className="font-bold">VITE_SUPABASE_URL</code> y{' '}
              <code className="font-bold">VITE_SUPABASE_ANON_KEY</code> en{' '}
              <span className="font-bold">Settings &gt; Secrets</span> para conectar con
              tu proyecto Supabase.
            </span>
          </div>
        )}

        <div className="bg-white p-6 rounded-3xl shadow-sm border border-gray-100 space-y-5">
          {mode !== 'forgot' && (
            <>
              <button
                type="button"
                onClick={handleGoogle}
                disabled={googleBusy || submitting || !isConfigured}
                className="w-full min-h-[48px] py-3 px-5 bg-white hover:bg-gray-50 text-gray-800 rounded-2xl border border-gray-300 text-sm font-bold flex items-center justify-center gap-3 active-scale disabled:opacity-50 transition-colors"
              >
                {googleBusy ? (
                  <RefreshCw size={18} className="animate-spin" />
                ) : (
                  <svg width="18" height="18" viewBox="0 0 48 48" aria-hidden="true">
                    <path fill="#EA4335" d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z" />
                    <path fill="#4285F4" d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z" />
                    <path fill="#FBBC05" d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z" />
                    <path fill="#34A853" d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z" />
                  </svg>
                )}
                Continuar con Google
              </button>
              <div className="flex items-center gap-3 text-xs font-semibold text-gray-500">
                <span className="flex-1 h-px bg-gray-200" />
                o con tu correo
                <span className="flex-1 h-px bg-gray-200" />
              </div>
            </>
          )}
          <form onSubmit={handleSubmit} className="space-y-4">
            <div className="space-y-1.5">
              <label
                htmlFor="auth-email"
                className="text-[10px] font-black text-gray-400 uppercase tracking-widest block px-1"
              >
                Email
              </label>
              <div className="relative">
                <Mail
                  size={18}
                  className="absolute left-3.5 top-1/2 -translate-y-1/2 text-gray-400"
                />
                <input
                  id="auth-email"
                  type="email"
                  required
                  autoComplete="email"
                  placeholder="tu@email.com"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  className="w-full bg-gray-50 rounded-xl pl-11 pr-4 py-3 text-sm font-medium text-gray-900 border border-gray-200 focus:border-indigo-500 focus:bg-white focus:outline-none transition-colors"
                />
              </div>
            </div>

            {mode !== 'forgot' && (
              <div className="space-y-1.5">
                <label
                  htmlFor="auth-password"
                  className="text-[10px] font-black text-gray-400 uppercase tracking-widest block px-1"
                >
                  Contraseña
                </label>
                <div className="relative">
                  <Lock
                    size={18}
                    className="absolute left-3.5 top-1/2 -translate-y-1/2 text-gray-400"
                  />
                  <input
                    id="auth-password"
                    type="password"
                    required
                    minLength={6}
                    autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
                    placeholder="••••••••"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    className="w-full bg-gray-50 rounded-xl pl-11 pr-4 py-3 text-sm font-medium text-gray-900 border border-gray-200 focus:border-indigo-500 focus:bg-white focus:outline-none transition-colors"
                  />
                </div>
                {mode === 'login' && (
                  <div className="flex justify-end pt-1">
                    <button
                      type="button"
                      onClick={() => switchMode('forgot')}
                      className="text-xs font-bold text-indigo-600 hover:text-indigo-800 transition-colors"
                    >
                      ¿Olvidaste tu contraseña?
                    </button>
                  </div>
                )}
              </div>
            )}

            {error && (
              <div className="p-3.5 bg-red-50 border border-red-200 rounded-2xl flex items-start gap-2.5 text-red-700 text-xs font-medium leading-relaxed">
                <AlertCircle size={16} className="shrink-0 mt-0.5" />
                <span>{error}</span>
              </div>
            )}

            {notice && (
              <div className="p-3.5 bg-green-50 border border-green-200 rounded-2xl flex items-start gap-2.5 text-green-800 text-xs font-medium leading-relaxed">
                <CheckCircle2 size={16} className="shrink-0 mt-0.5" />
                <span>{notice}</span>
              </div>
            )}

            <button
              type="submit"
              disabled={submitting || !isConfigured}
              className="w-full py-3.5 px-5 bg-indigo-600 hover:bg-indigo-700 text-white rounded-2xl text-xs font-black uppercase tracking-widest flex items-center justify-center gap-2 shadow-lg shadow-indigo-200 active-scale disabled:opacity-50 transition-colors"
            >
              {submitting ? (
                <>
                  <RefreshCw size={18} className="animate-spin" />
                  Procesando...
                </>
              ) : mode === 'forgot' ? (
                <>
                  <KeyRound size={18} />
                  Enviar enlace de recuperación
                </>
              ) : mode === 'login' ? (
                <>
                  <LogIn size={18} />
                  Iniciar sesión
                </>
              ) : (
                <>
                  <UserPlus size={18} />
                  Crear cuenta
                </>
              )}
            </button>
          </form>

          <div className="pt-2 border-t border-gray-100 text-center">
            {mode === 'forgot' ? (
              <button
                type="button"
                onClick={() => switchMode('login')}
                className="text-xs font-bold text-indigo-600 hover:text-indigo-800 transition-colors"
              >
                Volver al inicio de sesión
              </button>
            ) : (
              <button
                type="button"
                onClick={toggleMode}
                className="text-xs font-bold text-indigo-600 hover:text-indigo-800 transition-colors"
              >
                {mode === 'login'
                  ? '¿No tienes cuenta? Regístrate'
                  : '¿Ya tienes cuenta? Inicia sesión'}
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};

export default Auth;
