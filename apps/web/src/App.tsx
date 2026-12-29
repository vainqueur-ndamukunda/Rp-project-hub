import { Navigate, Route, Routes } from 'react-router-dom';
import { AuthProvider } from './auth/AuthProvider';
import { AppShell, RequireAuth, RoleGate } from './pages/AppShell';
import { ClaimPage } from './pages/ClaimPage';
import { DashboardHome } from './pages/DashboardHome';
import { AssignmentsPage } from './pages/AssignmentsPage';
import { ChapterTemplatesPage } from './pages/ChapterTemplatesPage';
import { MyProjectPage } from './pages/MyProjectPage';
import { ProjectDetailPage } from './pages/ProjectDetailPage';
import { ProjectsPage } from './pages/ProjectsPage';
import { SettingsPage } from './pages/SettingsPage';
import { StaffLoginPage } from './pages/StaffLoginPage';
import { SupervisorsPage } from './pages/SupervisorsPage';
import { TraineesPage } from './pages/TraineesPage';

export function App() {
  return (
    <AuthProvider>
      <Routes>
        <Route path="/" element={<Navigate to="/app" replace />} />
        <Route path="/login" element={<StaffLoginPage />} />
        <Route path="/claim/trainee" element={<ClaimPage kind="trainee" />} />
        <Route path="/claim/supervisor" element={<ClaimPage kind="supervisor" />} />
        <Route
          path="/app"
          element={
            <RequireAuth>
              <AppShell />
            </RequireAuth>
          }
        >
          <Route index element={<DashboardHome />} />
          <Route
            path="project"
            element={
              <RoleGate roles={['TRAINEE']}>
                <MyProjectPage />
              </RoleGate>
            }
          />
          <Route
            path="projects"
            element={
              <RoleGate roles={['ADMIN', 'HOD', 'SUPERVISOR']}>
                <ProjectsPage />
              </RoleGate>
            }
          />
          <Route path="projects/:projectId" element={<ProjectDetailPage />} />
          <Route
            path="trainees"
            element={
              <RoleGate roles={['HOD', 'ADMIN']}>
                <TraineesPage />
              </RoleGate>
            }
          />
          <Route
            path="supervisors"
            element={
              <RoleGate roles={['HOD', 'ADMIN']}>
                <SupervisorsPage />
              </RoleGate>
            }
          />
          <Route
            path="assignments"
            element={
              <RoleGate roles={['HOD', 'ADMIN']}>
                <AssignmentsPage />
              </RoleGate>
            }
          />
          <Route
            path="chapter-templates"
            element={
              <RoleGate roles={['HOD', 'ADMIN']}>
                <ChapterTemplatesPage />
              </RoleGate>
            }
          />
          <Route
            path="settings"
            element={
              <RoleGate roles={['ADMIN']}>
                <SettingsPage />
              </RoleGate>
            }
          />
        </Route>
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </AuthProvider>
  );
}

export default App;
