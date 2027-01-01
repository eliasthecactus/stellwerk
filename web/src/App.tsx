import { setTimeZone } from './day';
import { Suspense, lazy, useEffect, useMemo } from 'react';
import { Navigate, Route, Routes, useLocation, useParams } from 'react-router';
import { useQuery } from '@tanstack/react-query';
import { ApiError, api, type Directory, type Me, type Meta } from './api';
import { setLocale, t, type Locale } from './i18n';
import { AppCtx } from './app-context';
import { Layout } from './components/Layout';
import { Empty, Spinner } from './components/ui';
import { Login } from './pages/Login';
import { Dashboard } from './pages/Dashboard';
import { MyWork } from './pages/MyWork';
import { ModuleList } from './pages/ModuleList';
import { RecordDetail } from './pages/RecordDetail';
import { applyBranding, type Branding } from './branding';
import type { SearchHit } from '../../server/src/shared';

// Sign-in, the dashboard, My work, the registers and a record are part of the first download: almost every visit
// opens one of them. Every other page is loaded when somebody opens it, and so are the three public pages, so that a
// supplier who fills in a form does not download the whole application.
const forms = () => import('./pages/Forms');
const Forms = lazy(() => forms().then((m) => ({ default: m.Forms })));
const FormEditor = lazy(() => forms().then((m) => ({ default: m.FormEditor })));
const RequestDetail = lazy(() => forms().then((m) => ({ default: m.RequestDetail })));
const PublicForm = lazy(() => import('./pages/PublicForm').then((m) => ({ default: m.PublicForm })));

const workflows = () => import('./pages/Workflows');
const Workflows = lazy(() => workflows().then((m) => ({ default: m.Workflows })));
const WorkflowEditor = lazy(() => workflows().then((m) => ({ default: m.WorkflowEditor })));

const frameworks = () => import('./pages/Frameworks');
const Frameworks = lazy(() => frameworks().then((m) => ({ default: m.Frameworks })));
const FrameworkDetail = lazy(() => frameworks().then((m) => ({ default: m.FrameworkDetail })));
const FrameworkCompare = lazy(() => import('./pages/FrameworkCompare').then((m) => ({ default: m.FrameworkCompare })));

const kpis = () => import('./pages/Kpis');
const Kpis = lazy(() => kpis().then((m) => ({ default: m.Kpis })));
const KpiDetail = lazy(() => kpis().then((m) => ({ default: m.KpiDetail })));

const acknowledgements = () => import('./pages/Acknowledgements');
const Acknowledgements = lazy(() => acknowledgements().then((m) => ({ default: m.Acknowledgements })));
const CampaignDetail = lazy(() => acknowledgements().then((m) => ({ default: m.CampaignDetail })));
const MyAcknowledgement = lazy(() => acknowledgements().then((m) => ({ default: m.MyAcknowledgement })));
const PublicAcknowledgement = lazy(() => acknowledgements().then((m) => ({ default: m.PublicAcknowledgement })));

const campaigns = () => import('./pages/Campaigns');
const TrainingCampaigns = lazy(() => campaigns().then((m) => ({ default: m.TrainingCampaigns })));
const MyTraining = lazy(() => campaigns().then((m) => ({ default: m.MyTraining })));
const AccessReviews = lazy(() => campaigns().then((m) => ({ default: m.AccessReviews })));
const ReviewPage = lazy(() => campaigns().then((m) => ({ default: m.ReviewPage })));
const CampaignPage = lazy(() => campaigns().then((m) => ({ default: m.CampaignPage })));
const OldCampaignAddress = lazy(() => campaigns().then((m) => ({ default: m.OldCampaignAddress })));
const PublicCampaign = lazy(() => campaigns().then((m) => ({ default: m.PublicCampaign })));

const reports = () => import('./pages/Reports');
const Reports = lazy(() => reports().then((m) => ({ default: m.Reports })));
const ReportView = lazy(() => reports().then((m) => ({ default: m.ReportView })));
const ReportTypeEditor = lazy(() => import('./pages/ReportTypeEditor').then((m) => ({ default: m.ReportTypeEditor })));

const insight = () => import('./pages/Insight');
const Gaps = lazy(() => insight().then((m) => ({ default: m.Gaps })));
const Ask = lazy(() => insight().then((m) => ({ default: m.Ask })));
const templates = () => import('./pages/Templates');
const Templates = lazy(() => templates().then((m) => ({ default: m.Templates })));
const TemplatePage = lazy(() => templates().then((m) => ({ default: m.TemplatePage })));
const RecycleBin = lazy(() => import('./pages/RecycleBin').then((m) => ({ default: m.RecycleBin })));
const EvidenceReuse = lazy(() => import('./pages/EvidenceReuse').then((m) => ({ default: m.EvidenceReuse })));

const adminPeople = () => import('./pages/AdminPeople');
const AdminUsers = lazy(() => adminPeople().then((m) => ({ default: m.AdminUsers })));
const AdminGroups = lazy(() => adminPeople().then((m) => ({ default: m.AdminGroups })));
const AdminRoles = lazy(() => adminPeople().then((m) => ({ default: m.AdminRoles })));
const adminSettings = () => import('./pages/AdminSettings');
const AdminSettings = lazy(() => adminSettings().then((m) => ({ default: m.AdminSettings })));
const AdminAudit = lazy(() => adminSettings().then((m) => ({ default: m.AdminAudit })));
const AdminRegisters = lazy(() => import('./pages/AdminRegisters').then((m) => ({ default: m.AdminRegisters })));

const profile = () => import('./pages/Profile');
const Profile = lazy(() => profile().then((m) => ({ default: m.Profile })));
const Developers = lazy(() => profile().then((m) => ({ default: m.Developers })));

// The documentation and its Markdown renderer.
const Docs = lazy(() => import('./pages/Docs'));

/** Opens a record by its reference, for example /r/RSK-0003. Answers of the AI link here. */
function ByReference() {
  const ref = useLocation().pathname.split('/').pop() ?? '';
  const { data } = useQuery({
    queryKey: ['search', ref],
    queryFn: () => api<SearchHit[]>(`/api/search?q=${encodeURIComponent(ref)}`),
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
  timeZone: string;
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
        {/* Inside the layout: the sidebar stays while a page is fetched, and the error card of the layout shows when
            its file cannot be loaded, as in a tab that was open during an update. */}
        <Suspense fallback={<Spinner />}>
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
            <Route path="/templates" element={<Templates />} />
            <Route path="/templates/:id" element={<TemplatePage />} />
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
            <Route path="/docs/*" element={<Docs />} />
            <Route path="*" element={<Empty title={t('Page not found')} />} />
          </Routes>
        </Suspense>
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
  // Also the public pages wait for it: a day they suggest has to be one the server takes. Without an answer they go on.
  if (cfg.isPending) return <Spinner />;
  setTimeZone(cfg.data?.timeZone);
  if (isPublicForm)
    return (
      <Suspense fallback={<Spinner />}>
        <Routes>
          <Route path="/f/:token" element={<PublicForm />} />
          <Route path="/a/:token" element={<PublicAcknowledgement />} />
          <Route path="/c/:token" element={<PublicCampaign />} />
        </Routes>
      </Suspense>
    );
  if (!cfg.data) return <Spinner />;
  if (loc.pathname === '/login') {
    setLocale(cfg.data.locale);
    return <Login cfg={cfg.data} />;
  }
  return <Shell cfg={cfg.data} />;
}
