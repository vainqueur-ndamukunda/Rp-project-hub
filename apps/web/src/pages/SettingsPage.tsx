import { useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useAuth } from '../auth/AuthProvider';
import { apiRequest, errorMessage } from '../lib/api';
import { useAdminSettings } from '../lib/hooks';
import { Alert, Badge, Button, Card, EmptyState, Field, PageHeader, Spinner, TextArea } from '../components/ui';
import { SubmissionPolicyCard } from '../components/SubmissionPolicyCard';

export function SettingsPage() {
  const { session } = useAuth();
  const token = session?.access_token ?? null;
  const queryClient = useQueryClient();
  const settingsQuery = useAdminSettings(true);

  const [draft, setDraft] = useState<string | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [saveSuccess, setSaveSuccess] = useState<string | null>(null);

  const domainsSetting = settingsQuery.data?.find((setting) => setting.key === 'auth.institutional_email_domains');
  const currentDomains = Array.isArray(domainsSetting?.value)
    ? domainsSetting.value.filter((item): item is string => typeof item === 'string')
    : [];
  const domainsText = draft ?? currentDomains.join('\n');

  const saveDomains = useMutation({
    mutationFn: (domains: string[]) =>
      apiRequest<{ key: string; value: string[] }>('/admin/settings/institutional-email-domains', {
        method: 'PUT',
        body: { domains },
        token,
      }),
    onSuccess: async (result) => {
      setSaveError(null);
      setSaveSuccess(
        result.value.length > 0
          ? `Saved institutional email domain(s): ${result.value.join(', ')}.`
          : 'Saved.',
      );
      setDraft(null);
      await queryClient.invalidateQueries({ queryKey: ['admin', 'settings'] });
    },
    onError: (err) => {
      setSaveSuccess(null);
      setSaveError(errorMessage(err));
    },
  });

  function handleSave() {
    setSaveSuccess(null);
    setSaveError(null);
    const domains = domainsText
      .split(/[\s,;]+/)
      .map((item) => item.trim().toLowerCase().replace(/^@/, ''))
      .filter((item) => item.length > 0);
    if (domains.length === 0) {
      setSaveError('Enter at least one institutional email domain (for example institution.ac.rw).');
      return;
    }
    saveDomains.mutate(domains);
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title="Institution settings"
        description="ADMIN-managed configuration. Institutional policy is configurable and not hardcoded; only values saved here take effect."
      />

      <Card
        title="Institutional email domains for account activation"
        description="Trainees and supervisors can only activate accounts whose pre-registered institutional email uses one of these domains. With no domains configured, lookup and claim endpoints return 503 by design."
      >
        <div className="space-y-4">
          {domainsSetting ? (
            <div className="flex flex-wrap items-center gap-2 text-sm">
              <span className="text-slate-600">Currently active:</span>
              {currentDomains.length === 0 ? (
                <Badge tone="amber">None configured — claim disabled (503)</Badge>
              ) : (
                currentDomains.map((domain) => (
                  <Badge key={domain} tone="green">
                    {domain}
                  </Badge>
                ))
              )}
            </div>
          ) : null}
          <Field
            label="Allowed domains"
            htmlFor="settings-domains"
            hint="One domain per line or comma-separated. Enter domains only, without the @ symbol."
          >
            <TextArea
              id="settings-domains"
              rows={4}
              value={domainsText}
              onChange={(event) => {
                setDraft(event.target.value);
                setSaveError(null);
                setSaveSuccess(null);
              }}
              placeholder={'institution.ac.rw\ncampus.institution.ac.rw'}
            />
          </Field>
          {saveError ? <Alert kind="error">{saveError}</Alert> : null}
          {saveSuccess ? <Alert kind="success">{saveSuccess}</Alert> : null}
          <div className="flex flex-wrap gap-2">
            <Button onClick={handleSave} loading={saveDomains.isPending} disabled={settingsQuery.isPending}>
              Save domains
            </Button>
            {draft !== null ? (
              <Button
                variant="secondary"
                onClick={() => {
                  setDraft(null);
                  setSaveError(null);
                  setSaveSuccess(null);
                }}
                disabled={saveDomains.isPending}
              >
                Discard changes
              </Button>
            ) : null}
          </div>
        </div>
      </Card>

      <SubmissionPolicyCard settings={settingsQuery.data} loading={settingsQuery.isPending} token={token} />

      <Card title="All system settings" description="Read-only view of configurable policy settings stored in public.system_settings.">
        {settingsQuery.isPending ? (
          <Spinner label="Loading settings…" />
        ) : settingsQuery.isError ? (
          <Alert kind="error">{errorMessage(settingsQuery.error)}</Alert>
        ) : settingsQuery.data.length === 0 ? (
          <EmptyState>No settings found.</EmptyState>
        ) : (
          <div className="overflow-x-auto">
            <table className="min-w-full divide-y divide-slate-200 text-sm">
              <thead>
                <tr className="text-left text-xs uppercase tracking-wide text-slate-500">
                  <th className="px-3 py-2">Key</th>
                  <th className="px-3 py-2">Value</th>
                  <th className="px-3 py-2">Description</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {settingsQuery.data.map((setting) => (
                  <tr key={setting.key} className="align-top">
                    <td className="px-3 py-2 font-mono text-xs font-medium text-slate-900">{setting.key}</td>
                    <td className="px-3 py-2">
                      <code className="rounded bg-slate-100 px-1.5 py-0.5 font-mono text-xs text-slate-800">
                        {JSON.stringify(setting.value)}
                      </code>
                    </td>
                    <td className="px-3 py-2 text-slate-600">{setting.description ?? '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </div>
  );
}
