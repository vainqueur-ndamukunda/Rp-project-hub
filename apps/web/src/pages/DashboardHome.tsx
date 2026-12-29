import { Link } from 'react-router-dom';
import { useAppUser } from './AppShell';
import { useReferenceData } from '../lib/hooks';
import { Badge, Card, PageHeader } from '../components/ui';

const QUICK_LINKS: Record<string, { to: string; title: string; description: string }[]> = {
  ADMIN: [
    { to: '/app/projects', title: 'Projects', description: 'Browse all final-year projects, their chapters, submissions and status history.' },
    { to: '/app/chapter-templates', title: 'Chapter templates', description: 'Configure department and offering-specific chapters copied into new projects.' },
    { to: '/app/trainees', title: 'Trainees & import', description: 'Register trainees individually or import them from CSV with preview validation.' },
    { to: '/app/supervisors', title: 'Supervisors', description: 'Register supervisors and inspect active supervision workload.' },
    { to: '/app/assignments', title: 'Assignments', description: 'Assign or reassign supervisors individually or in bulk with rollback safety.' },
    { to: '/app/settings', title: 'Institution settings', description: 'Configure institutional email domains and the submission/upload policy.' },
  ],
  HOD: [
    { to: '/app/projects', title: 'Projects', description: 'Follow final-year projects in your department and review chapter submissions.' },
    { to: '/app/chapter-templates', title: 'Chapter templates', description: 'Configure the chapters copied into your department’s new projects.' },
    { to: '/app/trainees', title: 'Trainees & import', description: 'Register trainees for your department or import them from CSV.' },
    { to: '/app/supervisors', title: 'Supervisors', description: 'Register supervisors in your department and track workload.' },
    { to: '/app/assignments', title: 'Assignments', description: 'Assign supervisors to trainees with eligibility and workload checks.' },
  ],
  SUPERVISOR: [
    { to: '/app/projects', title: 'Projects', description: 'View the projects of trainees actively assigned to you and open their current submissions.' },
  ],
  TRAINEE: [
    { to: '/app/project', title: 'My project', description: 'Create your project, upload chapter files, submit the final book and track statuses.' },
  ],
};

export function DashboardHome() {
  const user = useAppUser();
  const isStaff = user.role === 'HOD' || user.role === 'ADMIN';
  const reference = useReferenceData(isStaff);

  const departmentLabel = (departmentId: string) => {
    const match = reference.data?.departments.find((d) => d.id === departmentId);
    return match ? `${match.name} (${match.code})` : departmentId;
  };

  const links = QUICK_LINKS[user.role] ?? [];

  return (
    <div className="space-y-6">
      <PageHeader
        title={`Welcome, ${user.fullName}`}
        description="Your account is active and authorised through the backend using your Supabase session and database role."
      />

      <div className="grid gap-6 lg:grid-cols-2">
        <Card title="Account">
          <dl className="space-y-3 text-sm">
            <div className="flex flex-wrap justify-between gap-2">
              <dt className="text-slate-500">Role</dt>
              <dd>
                <Badge tone={user.role === 'ADMIN' ? 'indigo' : user.role === 'HOD' ? 'green' : 'slate'}>{user.role}</Badge>
              </dd>
            </div>
            <div className="flex flex-wrap justify-between gap-2">
              <dt className="text-slate-500">Email</dt>
              <dd className="font-medium text-slate-900">{user.email}</dd>
            </div>
            <div className="flex flex-wrap justify-between gap-2">
              <dt className="text-slate-500">Email verified</dt>
              <dd>{user.emailConfirmed ? <Badge tone="green">Verified</Badge> : <Badge tone="amber">Not verified</Badge>}</dd>
            </div>
            <div className="flex flex-wrap justify-between gap-2">
              <dt className="text-slate-500">Profile ID</dt>
              <dd className="font-mono text-xs text-slate-700">{user.id}</dd>
            </div>
            {user.traineeId ? (
              <div className="flex flex-wrap justify-between gap-2">
                <dt className="text-slate-500">Linked trainee record</dt>
                <dd className="font-mono text-xs text-slate-700">{user.traineeId}</dd>
              </div>
            ) : null}
            {user.supervisorId ? (
              <div className="flex flex-wrap justify-between gap-2">
                <dt className="text-slate-500">Linked supervisor record</dt>
                <dd className="font-mono text-xs text-slate-700">{user.supervisorId}</dd>
              </div>
            ) : null}
          </dl>
        </Card>

        <Card title="Department scope">
          {isStaff ? (
            user.memberships.length > 0 ? (
              <ul className="space-y-2 text-sm">
                {user.memberships.map((membership) => (
                  <li
                    key={membership.departmentId}
                    className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2"
                  >
                    <span className="font-medium text-slate-800">{departmentLabel(membership.departmentId)}</span>
                    <span className="flex items-center gap-2">
                      <Badge tone="slate">{membership.roleInDepartment}</Badge>
                      <Badge tone={membership.isActive ? 'green' : 'red'}>{membership.isActive ? 'Active' : 'Inactive'}</Badge>
                    </span>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-sm text-slate-600">
                {user.role === 'ADMIN'
                  ? 'ADMIN accounts have institution-wide scope across all departments.'
                  : 'No active department membership is assigned to this HOD account. Contact an administrator.'}
              </p>
            )
          ) : (
            <p className="text-sm text-slate-600">
              Your account is linked to your pre-registered {user.role === 'TRAINEE' ? 'trainee' : 'supervisor'} record via
              verified institutional email. Department scope is derived from that record.
            </p>
          )}
          {isStaff && reference.data ? (
            <p className="mt-4 text-sm text-slate-600">
              Default maximum supervisor workload:{' '}
              <span className="font-semibold text-slate-900">{reference.data.maxWorkload}</span> active trainees
              <span className="text-slate-500"> (configurable in system settings)</span>.
            </p>
          ) : null}
        </Card>
      </div>

      {links.length > 0 ? (
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
          {links.map((link) => (
            <Link
              key={link.to}
              to={link.to}
              className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm transition hover:border-indigo-300 hover:shadow"
            >
              <h2 className="text-base font-semibold text-slate-900">{link.title}</h2>
              <p className="mt-1 text-sm text-slate-600">{link.description}</p>
              <span className="mt-3 inline-block text-sm font-medium text-indigo-700">Open →</span>
            </Link>
          ))}
        </div>
      ) : (
        <Card title="What's next">
          <p className="text-sm text-slate-600">
            Use the navigation above to open the sections available for your role. Nothing on this dashboard is
            simulated; every figure and action is backed by the API.
          </p>
        </Card>
      )}
    </div>
  );
}
