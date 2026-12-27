import { Suspense, lazy, useEffect, useMemo } from 'react';
import { Navigate, Route, Routes, useLocation, useParams } from 'react-router';
import { useQuery } from '@tanstack/react-query';
import { ApiError, api, type Directory, type Me, type Meta } from './api';
import { setLocale, t, type Locale } from './i18n';
import { AppCtx } from './app-context';
import { Layout } from './components/Layout';
import { Empty, Spinner } from './components/ui';
import { Login } from './pages/Login';
import { PublicForm } from './pages/PublicForm';
import { Dashboard } from './pages/Dashboard';
import { MyWork } from './pages/MyWork';
import { ModuleList } from './pages/ModuleList';
import { RecordDetail } from './pages/RecordDetail';
import { Forms, FormEditor, RequestDetail } from './pages/Forms';
import { Workflows, WorkflowEditor } from './pages/Workflows';
import { AdminUsers, AdminGroups, AdminRoles } from './pages/AdminPeople';
import { AdminSettings, AdminAudit } from './pages/AdminSettings';
import { Profile, Developers } from './pages/Profile';
import { Frameworks, FrameworkDetail } from './pages/Frameworks';
import { Kpis, KpiDetail } from './pages/Kpis';
import { Acknowledgements, CampaignDetail, MyAcknowledgement, PublicAcknowledgement } from './pages/Acknowledgements';
import { Ask, Gaps } from './pages/Insight';
import { AdminRegisters } from './pages/AdminRegisters';
import { applyBranding, type Branding } from './branding';
import { Reports, ReportView } from './pages/Reports';
import { ReportTypeEditor } from './pages/ReportTypeEditor';
import { EvidenceReuse } from './pages/EvidenceReuse';
import { FrameworkCompare } from './pages/FrameworkCompare';
import { RecycleBin } from './pages/RecycleBin';
import {
  AccessReviews,
  CampaignPage,
  MyTraining,
  OldCampaignAddress,
  PublicCampaign,
  ReviewPage,
  TrainingCampaigns,
} from './pages/Campaigns';

// The documentation and its Markdown renderer are loaded when someone opens it.
const Docs = lazy(() => import('./pages/Docs'));

/** Opens a record by its reference, for example /r/RSK-0003. Answers of the AI link here. */
function ByReference() {
  const ref = useLocation().pathname.split('/').pop() ?? '';
  const { data } = useQuery({
    queryKey: ['search', ref],
    queryFn: () => api<any[]>(`/api/search?q=${encodeURIComponent(ref)}`),
  });
  if (!data) return <Spinner />;
  const hit = data.find((r) => r.ref === ref);
  return hit ? <Navigate to={`/m/${hit.module}/${hit.id}`} replace /> : <Empty title={t('Page not found')} />;
}

/** One instance per record: an unsent comment or an open dialog never travels to the next record. */
function RecordPage() {
  const { module, id } = useParams();
  return <RecordDetail key={`${module}/${id}`} />;
}

export type AuthConfig = {
  version: string;
  orgName: string;
  branding: Branding;
  locale: Locale;
  localEnabled: boolean;
  oidc: { enabled: boolean; buttonLabel: string };
};

function Shell({ cfg }: { cfg: AuthConfig }) {
  const loc = useLocation();
  const me = useQuery({ queryKey: ['me'], queryFn: () => api<Me>('/api/me') });
  const meta = useQuery({ queryKey: ['meta'], queryFn: () => api<Meta>('/api/meta'), enabled: !!me.data });
  const directory = useQuery({
    queryKey: ['directory'],
    queryFn: () => api<Directory>('/api/directory'),
    enabled: !!me.data,
  });
  const locale = (me.data?.locale as Locale) || cfg.locale || 'en';
  setLocale(locale);
  const state = useMemo(
    () =>
      me.data && meta.data && directory.data
        ? { me: me.data, meta: meta.data, directory: directory.data, orgName: cfg.orgName, branding: cfg.branding }
        : null,
    [me.data, meta.data, directory.data, cfg.orgName, cfg.branding],
  );
  if (me.error instanceof ApiError && me.error.status === 401)
    return (
      <Navigate
        to={loc.pathname === '/' ? '/login' : `/login?next=${encodeURIComponent(loc.pathname + loc.search)}`}
        replace
      />
    );
  if (!state) return <Spinner />;
  return (
    <AppCtx.Provider value={state} key={locale}>
      <Layout>
        <Routes>
          <Route path="/" element={<Dashboard />} />
          <Route path="/work" element={<MyWork />} />
          {/* Reminder mails sent before 0.9.1 point here. */}
          <Route path="/my-work" element={<Navigate to="/work" replace />} />
          <Route path="/m/:module" element={<ModuleList />} />
          <Route path="/m/:module/:id" element={<RecordPage />} />
          <Route path="/forms" element={<Forms />} />
          <Route path="/forms/requests/:id" element={<RequestDetail />} />
          <Route path="/forms/:id" element={<FormEditor />} />
          <Route path="/workflows" element={<Workflows />} />
          <Route path="/workflows/:id" element={<WorkflowEditor />} />
          <Route path="/r/:ref" element={<ByReference />} />
          <Route path="/frameworks" element={<Frameworks />} />
          <Route path="/frameworks/:key" element={<FrameworkDetail />} />
          <Route path="/frameworks/:key/compare/:other" element={<FrameworkCompare />} />
          <Route path="/kpis" element={<Kpis />} />
          <Route path="/kpis/:id" element={<KpiDetail />} />
          <Route path="/acknowledgements" element={<Acknowledgements />} />
          <Route path="/acknowledgements/mine/:id" element={<MyAcknowledgement />} />
          <Route path="/acknowledgements/:id" element={<CampaignDetail />} />
          <Route path="/training-campaigns" element={<TrainingCampaigns />} />
          <Route path="/training-campaigns/mine/:iid" element={<MyTraining />} />
          <Route path="/training-campaigns/:id" element={<CampaignPage />} />
          <Route path="/access-reviews" element={<AccessReviews />} />
          <Route path="/access-reviews/:id/review" element={<ReviewPage />} />
          <Route path="/access-reviews/:id" element={<CampaignPage />} />
          {/* Until 0.36 both were one page under /campaigns. Mails and bookmarks from then still point there. */}
          <Route path="/campaigns" element={<OldCampaignAddress to="list" />} />
          <Route path="/campaigns/mine/:iid" element={<OldCampaignAddress to="mine" />} />
          <Route path="/campaigns/:id/review" element={<OldCampaignAddress to="review" />} />
          <Route path="/campaigns/:id" element={<CampaignPage />} />
          <Route path="/reports" element={<Reports />} />
          <Route path="/reports/types/:id" element={<ReportTypeEditor />} />
          <Route path="/reports/:id" element={<ReportView />} />
          <Route path="/gaps" element={<Gaps />} />
          <Route path="/recycle-bin" element={<RecycleBin />} />
          <Route path="/evidence-reuse" element={<EvidenceReuse />} />
          <Route path="/ask" element={<Ask />} />
          <Route path="/admin/registers" element={<AdminRegisters />} />
          <Route path="/admin/users" element={<AdminUsers />} />
          <Route path="/admin/groups" element={<AdminGroups />} />
          <Route path="/admin/roles" element={<AdminRoles />} />
          <Route path="/admin/settings" element={<AdminSettings />} />
          <Route path="/admin/audit" element={<AdminAudit />} />
          <Route path="/profile" element={<Profile />} />
          <Route path="/developers" element={<Developers />} />
          <Route
            path="/docs/*"
            element={
              <Suspense fallback={<Spinner />}>
                <Docs />
              </Suspense>
            }
          />
          <Route path="*" element={<Empty title={t('Page not found')} />} />
        </Routes>
      </Layout>
    </AppCtx.Provider>
  );
}

export function App() {
  const loc = useLocation();
  const isPublicForm =
    loc.pathname.startsWith('/f/') || loc.pathname.startsWith('/a/') || loc.pathname.startsWith('/c/');
  const cfg = useQuery({ queryKey: ['auth-config'], queryFn: () => api<AuthConfig>('/api/auth/config') });
  // Only the name and the accent are applied; the branding object itself is a new one after every fetch.
  useEffect(() => {
    applyBranding(cfg.data?.branding);
  }, [cfg.data?.branding?.accent, cfg.data?.branding?.name]); // oxlint-disable-line react/exhaustive-deps
  if (isPublicForm)
    return (
      <Routes>
        <Route path="/f/:token" element={<PublicForm />} />
        <Route path="/a/:token" element={<PublicAcknowledgement />} />
        <Route path="/c/:token" element={<PublicCampaign />} />
      </Routes>
    );
  if (!cfg.data) return <Spinner />;
  if (loc.pathname === '/login') {
    setLocale(cfg.data.locale);
    return <Login cfg={cfg.data} />;
  }
  return <Shell cfg={cfg.data} />;
}
