import type { ReactNode } from 'react';
import { Link, NavLink, Navigate, Outlet, useOutletContext } from 'react-router-dom';
import { useAuth } from '../auth/AuthProvider';
import { ApiError, errorMessage } from '../lib/api';
import { useMe } from '../lib/hooks';
import type { AuthUser, UserRole } from '../lib/types';
import { Badge, Button, Card, Spinner } from '../components/ui';

function CenteredPanel({ children }: { children: ReactNode }) {
  return (
    <main className="flex min-h-screen items-center justify-center bg-slate-100 px-4 py-10">
      <div className="w-full max-w-lg">{children}</div>
    </main>
  );
}

export function RequireAuth({ children }: { children: ReactNode }) {
  const { session, loading } = useAuth();
  if (loading) {
    return (
      <CenteredPanel>
        <Spinner label="Checking your session…" />
      </CenteredPanel>
    );
  }
  if (!session) return <Navigate to="/login" replace />;
  return <>{children}</>;
}

interface AppOutletContext {
  user: AuthUser;
}

export function useAppUser(): AuthUser {
  return useOutletContext<AppOutletContext>().user;
}

export function RoleGate({ roles, children }: { roles: UserRole[]; children: ReactNode }) {
  const user = useAppUser();
  if (!roles.includes(user.role)) {
    return (
      <Card title="Access denied">
        <p className="text-sm text-slate-600">
          Your role ({user.role}) is not permitted to view this section.
        </p>
      </Card>
    );
  }
  return <>{children}</>;
}

const NAV_ITEMS: { to: string; label: string; roles: UserRole[]; end?: boolean }[] = [
  { to: '/app', label: 'Overview', roles: ['ADMIN', 'HOD', 'SUPERVISOR', 'TRAINEE'], end: true },
  { to: '/app/project', label: 'My project', roles: ['TRAINEE'] },
  { to: '/app/projects', label: 'Projects', roles: ['ADMIN', 'HOD', 'SUPERVISOR'] },
  { to: '/app/trainees', label: 'Trainees & import', roles: ['ADMIN', 'HOD'] },
  { to: '/app/supervisors', label: 'Supervisors', roles: ['ADMIN', 'HOD'] },
  { to: '/app/assignments', label: 'Assignments', roles: ['ADMIN', 'HOD'] },
  { to: '/app/chapter-templates', label: 'Chapter templates', roles: ['HOD', 'ADMIN'] },
  { to: '/app/settings', label: 'Institution settings', roles: ['ADMIN'] },
];

export function AppShell() {
  const { signOut } = useAuth();
  const meQuery = useMe();

  if (meQuery.isPending) {
    return (
      <CenteredPanel>
        <Spinner label="Loading your profile…" />
      </CenteredPanel>
    );
  }

  if (meQuery.isError) {
    const error = meQuery.error;
    const status = error instanceof ApiError ? error.status : 0;
    return (
      <CenteredPanel>
        <Card title="We couldn't open your account">
          <div className="space-y-3 text-sm text-slate-700">
            <p>{errorMessage(error)}</p>
            {status === 401 ? (
              <p className="text-slate-600">
                Your email sign-in succeeded, but this account is not linked to an active profile yet. If you are a trainee
                or supervisor with an unclaimed record, activate your account with the institutional email verification
                code. Staff accounts are created by the system administrator.
              </p>
            ) : null}
            <div className="flex flex-wrap gap-2">
              <Button variant="secondary" onClick={() => void meQuery.refetch()}>
                Try again
              </Button>
              {status === 401 ? (
                <>
                  <Link
                    to="/claim/trainee"
                    className="rounded-lg border border-slate-300 px-3.5 py-2 text-sm font-medium text-slate-800 hover:bg-slate-50"
                  >
                    Activate trainee account
                  </Link>
                  <Link
                    to="/claim/supervisor"
                    className="rounded-lg border border-slate-300 px-3.5 py-2 text-sm font-medium text-slate-800 hover:bg-slate-50"
                  >
                    Activate supervisor account
                  </Link>
                </>
              ) : null}
              <Button
                variant="ghost"
                onClick={() => {
                  void signOut();
                }}
              >
                Sign out
              </Button>
            </div>
          </div>
        </Card>
      </CenteredPanel>
    );
  }

  const user = meQuery.data;
  const visibleNav = NAV_ITEMS.filter((item) => item.roles.includes(user.role));

  return (
    <div className="min-h-screen bg-slate-100">
      <header className="border-b border-slate-200 bg-white">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-3 px-4 py-3 sm:px-6">
          <Link to="/app" className="flex items-center gap-2">
            <span className="flex h-9 w-9 items-center justify-center rounded-lg bg-indigo-600 text-sm font-bold text-white">
              RP
            </span>
            <span>
              <span className="block text-sm font-semibold text-slate-900">RP Gishari FYP Supervision</span>
              <span className="block text-xs text-slate-500">Final-year project &amp; repository system</span>
            </span>
          </Link>
          <div className="flex items-center gap-3">
            <div className="text-right">
              <p className="text-sm font-medium text-slate-900">{user.fullName}</p>
              <div className="mt-0.5 flex items-center justify-end gap-2">
                <span className="text-xs text-slate-500">{user.email}</span>
                <Badge tone={user.role === 'ADMIN' ? 'indigo' : user.role === 'HOD' ? 'green' : 'slate'}>{user.role}</Badge>
              </div>
            </div>
            <Button
              variant="secondary"
              onClick={() => {
                void signOut();
              }}
            >
              Sign out
            </Button>
          </div>
        </div>
        <nav className="mx-auto max-w-7xl px-4 sm:px-6" aria-label="Primary">
          <div className="flex gap-1 overflow-x-auto">
            {visibleNav.map((item) => (
              <NavLink
                key={item.to}
                to={item.to}
                end={item.end}
                className={({ isActive }) =>
                  `whitespace-nowrap border-b-2 px-3 py-2.5 text-sm font-medium transition ${
                    isActive
                      ? 'border-indigo-600 text-indigo-700'
                      : 'border-transparent text-slate-600 hover:border-slate-300 hover:text-slate-900'
                  }`
                }
              >
                {item.label}
              </NavLink>
            ))}
          </div>
        </nav>
      </header>
      <main className="mx-auto max-w-7xl px-4 py-6 sm:px-6">
        <Outlet context={{ user } satisfies AppOutletContext} />
      </main>
    </div>
  );
}
