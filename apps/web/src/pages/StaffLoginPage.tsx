import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { Link, Navigate, useNavigate } from 'react-router-dom';
import { useAuth } from '../auth/AuthProvider';
import { errorMessage } from '../lib/api';
import { Alert, Button, Card, Field, TextInput } from '../components/ui';

const loginSchema = z.object({
  email: z.email('Enter a valid email address'),
  password: z.string().min(1, 'Password is required'),
});

type LoginValues = z.infer<typeof loginSchema>;

export function StaffLoginPage() {
  const { session, signInWithPassword, configured } = useAuth();
  const navigate = useNavigate();
  const [submitError, setSubmitError] = useState<string | null>(null);
  const {
    register,
    handleSubmit,
    formState: { errors, isSubmitting },
  } = useForm<LoginValues>({ resolver: zodResolver(loginSchema) });

  if (session) {
    return <Navigate to="/app" replace />;
  }

  const onSubmit = handleSubmit(async (values) => {
    setSubmitError(null);
    try {
      await signInWithPassword(values.email.trim().toLowerCase(), values.password);
      navigate('/app', { replace: true });
    } catch (err) {
      setSubmitError(errorMessage(err));
    }
  });

  return (
    <main className="flex min-h-screen items-center justify-center bg-slate-100 px-4 py-10">
      <div className="w-full max-w-md space-y-5">
        <div className="text-center">
          <p className="text-xs font-semibold uppercase tracking-[0.2em] text-indigo-600">Rwanda Polytechnic · Gishari</p>
          <h1 className="mt-2 text-2xl font-semibold text-slate-900">Final-Year Project Supervision</h1>
          <p className="mt-1 text-sm text-slate-600">Staff sign in (ADMIN, HOD, SUPERVISOR)</p>
        </div>

        {!configured ? (
          <Alert kind="error" title="Supabase frontend configuration missing">
            Set <code>VITE_SUPABASE_URL</code> and <code>VITE_SUPABASE_ANON_KEY</code> in <code>apps/web/.env</code>.
          </Alert>
        ) : null}

        <Card>
          <form className="space-y-4" onSubmit={onSubmit} noValidate>
            <Field label="Email" htmlFor="login-email" error={errors.email?.message}>
              <TextInput
                id="login-email"
                type="email"
                autoComplete="email"
                placeholder="name@institution.ac.rw"
                {...register('email')}
              />
            </Field>
            <Field label="Password" htmlFor="login-password" error={errors.password?.message}>
              <TextInput
                id="login-password"
                type="password"
                autoComplete="current-password"
                {...register('password')}
              />
            </Field>
            {submitError ? <Alert kind="error">{submitError}</Alert> : null}
            <Button type="submit" className="w-full" loading={isSubmitting} disabled={!configured}>
              Sign in
            </Button>
          </form>
        </Card>

        <div className="rounded-xl border border-slate-200 bg-white p-4 text-sm text-slate-700 shadow-sm">
          <p className="font-medium text-slate-900">Activating your account for the first time?</p>
          <p className="mt-1 text-slate-600">
            Trainees and supervisors activate their account only with the institutional email verification code sent to the
            address registered by their HOD.
          </p>
          <div className="mt-3 flex flex-wrap gap-2">
            <Link
              to="/claim/trainee"
              className="rounded-lg border border-slate-300 px-3 py-1.5 text-sm font-medium text-slate-800 hover:bg-slate-50"
            >
              Activate trainee account
            </Link>
            <Link
              to="/claim/supervisor"
              className="rounded-lg border border-slate-300 px-3 py-1.5 text-sm font-medium text-slate-800 hover:bg-slate-50"
            >
              Activate supervisor account
            </Link>
          </div>
        </div>
      </div>
    </main>
  );
}
