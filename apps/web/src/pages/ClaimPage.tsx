import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Link, useNavigate } from 'react-router-dom';
import { requireSupabase } from '../lib/supabase';
import { apiRequest, errorMessage } from '../lib/api';
import type { SupervisorLookup, TraineeLookup } from '../lib/types';
import { Alert, Button, Card, Field, Spinner, TextInput } from '../components/ui';

type ClaimKind = 'trainee' | 'supervisor';
type Step = 'identify' | 'lookup' | 'verify' | 'done';

interface ClaimResult {
  profileId: string;
  role: 'TRAINEE' | 'SUPERVISOR';
  traineeId?: string;
  supervisorId?: string;
}

interface ClaimPageProps {
  kind: ClaimKind;
}

export function ClaimPage({ kind }: ClaimPageProps) {
  const isTrainee = kind === 'trainee';
  const queryClient = useQueryClient();
  const navigate = useNavigate();

  const [identifier, setIdentifier] = useState('');
  const [step, setStep] = useState<Step>('identify');
  const [lookup, setLookup] = useState<TraineeLookup | SupervisorLookup | null>(null);
  const [sentEmail, setSentEmail] = useState<string | null>(null);
  const [otp, setOtp] = useState('');
  const [result, setResult] = useState<ClaimResult | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const idLabel = isTrainee ? 'Registration number' : 'Employee number';
  const idPlaceholder = isTrainee ? 'e.g. REG/2026/001' : 'e.g. EMP-001';

  function resetFlow() {
    setStep('identify');
    setLookup(null);
    setSentEmail(null);
    setOtp('');
    setResult(null);
    setError(null);
  }

  async function handleLookup() {
    const trimmed = identifier.trim();
    if (!trimmed) {
      setError(`${idLabel} is required.`);
      return;
    }
    setBusy(true);
    setError(null);
    setLookup(null);
    try {
      const path = isTrainee
        ? `/trainees/lookup/${encodeURIComponent(trimmed)}`
        : `/supervisors/lookup/${encodeURIComponent(trimmed)}`;
      const data = await apiRequest<TraineeLookup | SupervisorLookup>(path);
      setLookup(data);
      setStep('lookup');
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  async function handleSendOtp() {
    setBusy(true);
    setError(null);
    try {
      const path = isTrainee ? '/auth/claim/start' : '/auth/claim/supervisor/start';
      const body = isTrainee
        ? { registrationNumber: identifier.trim() }
        : { employeeNumber: identifier.trim() };
      const data = await apiRequest<{ email: string }>(path, { method: 'POST', body });
      setSentEmail(data.email);
      setStep('verify');
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  async function handleVerifyAndComplete() {
    const code = otp.trim();
    if (!code) {
      setError('Enter the verification code from your institutional email.');
      return;
    }
    if (!sentEmail) {
      setError('Request a verification code first.');
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const client = requireSupabase();
      const { data, error: verifyError } = await client.auth.verifyOtp({
        email: sentEmail,
        token: code,
        type: 'email',
      });
      if (verifyError || !data.session) {
        throw new Error(verifyError?.message ?? 'The verification code could not be verified.');
      }
      const completePath = isTrainee ? '/auth/claim/complete' : '/auth/claim/supervisor/complete';
      const body = isTrainee
        ? { registrationNumber: identifier.trim() }
        : { employeeNumber: identifier.trim() };
      const completed = await apiRequest<ClaimResult>(completePath, {
        method: 'POST',
        body,
        token: data.session.access_token,
      });
      setResult(completed);
      setStep('done');
      await queryClient.invalidateQueries({ queryKey: ['me'] });
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  const backLink = (
    <Link to="/login" className="text-sm font-medium text-indigo-700 hover:underline">
      ← Back to sign in
    </Link>
  );

  return (
    <main className="flex min-h-screen items-center justify-center bg-slate-100 px-4 py-10">
      <div className="w-full max-w-xl space-y-4">
        <div>
          <p className="text-xs font-semibold uppercase tracking-[0.2em] text-indigo-600">Rwanda Polytechnic · Gishari</p>
          <h1 className="mt-1 text-2xl font-semibold text-slate-900">
            {isTrainee ? 'Activate trainee account' : 'Activate supervisor account'}
          </h1>
          <p className="mt-1 text-sm text-slate-600">
            Your {idLabel.toLowerCase()} alone never activates or claims the account. A one-time code is sent only to the
            institutional email address your HOD registered.
          </p>
        </div>

        <Card>
          {step === 'identify' || step === 'lookup' ? (
            <div className="space-y-4">
              <Field label={idLabel} htmlFor="claim-identifier" hint="Use the value printed on your academic or staff record.">
                <TextInput
                  id="claim-identifier"
                  value={identifier}
                  onChange={(event) => {
                    setIdentifier(event.target.value);
                    if (step === 'lookup') {
                      setStep('identify');
                      setLookup(null);
                    }
                  }}
                  placeholder={idPlaceholder}
                  autoComplete="off"
                />
              </Field>
              {error ? <Alert kind="error">{error}</Alert> : null}
              {step === 'identify' ? (
                <Button onClick={handleLookup} loading={busy} disabled={!identifier.trim()}>
                  Find my record
                </Button>
              ) : null}
              {step === 'lookup' && lookup ? (
                <div className="space-y-4">
                  <dl className="grid grid-cols-1 gap-x-6 gap-y-2 rounded-lg border border-slate-200 bg-slate-50 p-4 text-sm sm:grid-cols-2">
                    <div>
                      <dt className="text-xs uppercase tracking-wide text-slate-500">Full name</dt>
                      <dd className="font-medium text-slate-900">{lookup.fullName}</dd>
                    </div>
                    <div>
                      <dt className="text-xs uppercase tracking-wide text-slate-500">Department</dt>
                      <dd className="font-medium text-slate-900">{lookup.department}</dd>
                    </div>
                    {'qualificationLevel' in lookup ? (
                      <>
                        <div>
                          <dt className="text-xs uppercase tracking-wide text-slate-500">Programme / Technology</dt>
                          <dd className="font-medium text-slate-900">
                            {lookup.programme ?? lookup.technology ?? '—'}
                          </dd>
                        </div>
                        <div>
                          <dt className="text-xs uppercase tracking-wide text-slate-500">Level &amp; academic year</dt>
                          <dd className="font-medium text-slate-900">
                            {lookup.qualificationLevel} · {lookup.academicYear}
                          </dd>
                        </div>
                      </>
                    ) : null}
                    <div className="sm:col-span-2">
                      <dt className="text-xs uppercase tracking-wide text-slate-500">Institutional email on record</dt>
                      <dd className="font-medium text-slate-900">{lookup.maskedInstitutionalEmail}</dd>
                    </div>
                  </dl>
                  <p className="text-sm text-slate-600">
                    If this is you, send a verification code to the registered institutional email address.
                  </p>
                  <Button onClick={handleSendOtp} loading={busy} disabled={Boolean(sentEmail)}>
                    {sentEmail ? 'Verification code sent' : 'Send verification code'}
                  </Button>
                </div>
              ) : null}
            </div>
          ) : null}

          {step === 'verify' ? (
            <div className="space-y-4">
              <Alert kind="info">
                A verification code was sent to <span className="font-semibold">{sentEmail}</span>. Check your institutional
                inbox (local development delivers to Mailpit at{' '}
                <a className="underline" href="http://127.0.0.1:54324" target="_blank" rel="noreferrer">
                  127.0.0.1:54324
                </a>
                ).
              </Alert>
              <Field label="Verification code" htmlFor="claim-otp" hint="Enter the numeric code from the email.">
                <TextInput
                  id="claim-otp"
                  value={otp}
                  onChange={(event) => setOtp(event.target.value)}
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  placeholder="6-digit code"
                  maxLength={12}
                />
              </Field>
              {error ? <Alert kind="error">{error}</Alert> : null}
              <div className="flex flex-wrap gap-2">
                <Button onClick={handleVerifyAndComplete} loading={busy} disabled={!otp.trim()}>
                  Verify code and activate account
                </Button>
                <Button variant="secondary" onClick={handleSendOtp} loading={busy} disabled={busy}>
                  Resend code
                </Button>
                <Button variant="ghost" onClick={resetFlow} disabled={busy}>
                  Start over
                </Button>
              </div>
            </div>
          ) : null}

          {step === 'done' && result ? (
            <div className="space-y-4">
              <Alert kind="success" title="Account activated">
                Your account is linked as <span className="font-semibold">{result.role}</span>. You can now open your
                dashboard.
              </Alert>
              <dl className="grid grid-cols-1 gap-2 rounded-lg border border-slate-200 bg-slate-50 p-4 text-sm">
                <div>
                  <dt className="text-xs uppercase tracking-wide text-slate-500">Profile ID</dt>
                  <dd className="font-mono text-xs text-slate-800">{result.profileId}</dd>
                </div>
                <div>
                  <dt className="text-xs uppercase tracking-wide text-slate-500">
                    {isTrainee ? 'Trainee record ID' : 'Supervisor record ID'}
                  </dt>
                  <dd className="font-mono text-xs text-slate-800">{result.traineeId ?? result.supervisorId}</dd>
                </div>
              </dl>
              <Button onClick={() => navigate('/app')}>Open dashboard</Button>
            </div>
          ) : null}

          {busy && step !== 'verify' ? <div className="mt-4"><Spinner label="Contacting server…" /></div> : null}
        </Card>
        {backLink}
      </div>
    </main>
  );
}
