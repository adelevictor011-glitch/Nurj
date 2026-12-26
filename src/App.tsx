import { Suspense, lazy, useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { AnimatePresence, MotionConfig, motion } from 'framer-motion';
import {
  ArrowLeft,
  ArrowRight,
  BadgeCheck,
  BarChart3,
  BookOpen,
  Bookmark,
  Calculator,
  BrainCircuit,
  CalendarRange,
  Check,
  ChevronDown,
  CircleUserRound,
  Clipboard,
  Command,
  Copy,
  CreditCard,
  FileText,
  Gauge,
  History,
  Home,
  Layers3,
  LogOut,
  Mail,
  Menu,
  MessageSquare,
  Orbit,
  PanelLeftClose,
  Rocket,
  Settings2,
  ShieldCheck,
  Sparkles,
  Target,
  TrendingUp,
  WandSparkles,
  WifiOff,
  Zap,
  type LucideIcon,
} from 'lucide-react';
import type { User } from '@supabase/supabase-js';
import { useDismiss } from './lib/useDismiss';
import { ATTRIBUTION_EVENT, HEARD_OPTIONS, captureRef, setHeardFrom, syncAttribution } from './lib/attribution';
import { GOALS, GUIDES, QUIZ, STAGES } from './data';
import { api, type RefundStatus, type SectorInsights } from './lib/api';
import { assignStage, classifyBusiness, localPrompt } from './lib/business';
import { isSupabaseConfigured, supabase } from './lib/supabase';
import { SavedSnippets } from './components/SavedSnippets';
import { TransferCheckout } from './components/TransferCheckout';
import { SectorInsightsCard, goalWinRate } from './components/SectorInsights';
import { useUsageConfirm } from './components/UsageConfirm';
import { SaveToLibrary } from './components/SaveToLibrary';
import { ChannelPanel } from './components/ChannelPanel';
import { RichText } from './components/RichText';
import { toPlainText } from './lib/markdownBlocks';
import { Library } from './components/Library';
import { WinLog, RoiLine } from './components/WinLog';
import { Businesses } from './components/Businesses';
import { ConsentCheckbox, ConsentGate, LegalLinks, LegalPage } from './components/Legal';
import { LEGAL_VERSION, legalFromPath } from './legal';
import type {
  EnhanceResult,
  GenerateResult,
  GuideBlock,
  GuideItem,
  PlanKey,
  PromptHistoryItem,
  ScreenKey,
  StageKey,
  UsageStatus,
  UserProfile,
} from './types';

// Loaded only when opened, so the first screen downloads less on mobile data.
const Calculators = lazy(() => import('./components/Calculators').then((m) => ({ default: m.Calculators })));
const AdminConsole = lazy(() => import('./components/AdminConsole').then((m) => ({ default: m.AdminConsole })));
const loadGuideContent = () => import('./guides-content').then((m) => m.GUIDE_CONTENT);

function ScreenLoading() {
  return <div className="screen-loading" role="status" aria-live="polite">Loading…</div>;
}

// Paid plans stay hidden until billing launches. Set VITE_BILLING_LIVE=true in
// Vercel (with PAYSTACK_SECRET_KEY) and redeploy to switch card checkout on.
// VITE_TRANSFER_LIVE=true (with the BANK_* variables) opens bank transfer
// checkout instead, while card payments are not live yet.
const CARD_LIVE = import.meta.env.VITE_BILLING_LIVE === 'true';
const TRANSFER_LIVE = !CARD_LIVE && import.meta.env.VITE_TRANSFER_LIVE === 'true';
const BILLING_LIVE = CARD_LIVE || TRANSFER_LIVE;

const EMPTY_USAGE: UsageStatus = {
  prompt: { used: 0, limit: 5, remaining: 5 },
  enhance: { used: 0, limit: 3, remaining: 3 },
};

const ICONS: Record<string, LucideIcon> = {
  MessageSquare,
  Mail,
  Target,
  BadgeNaira: CreditCard,
  CalendarRange,
  FileText,
  Rocket,
  Sparkles,
};

const NAV_ITEMS: Array<{ screen: ScreenKey; label: string; icon: LucideIcon }> = [
  { screen: 'home', label: 'Command', icon: Home },
  { screen: 'generate', label: 'Studio', icon: WandSparkles },
  { screen: 'enhance', label: 'Enhance', icon: BrainCircuit },
  { screen: 'library', label: 'Library', icon: Bookmark },
  { screen: 'tools', label: 'Calculators', icon: Calculator },
  { screen: 'guides', label: 'Playbooks', icon: BookOpen },
  { screen: 'history', label: 'History', icon: History },
];

const DEFAULT_PROFILE: UserProfile = {
  id: 'guest',
  display_name: 'Builder',
  business_description: null,
  target_customer: null,
  business_category: null,
  stage: null,
  plan: 'free',
  plan_expires_at: null,
  onboarding_complete: false,
  momentum_score: 18,
};

function loadLocal<T>(key: string, fallback: T): T {
  try {
    const value = localStorage.getItem(key);
    return value ? (JSON.parse(value) as T) : fallback;
  } catch {
    return fallback;
  }
}

function App() {
  const [screen, setScreen] = useState<ScreenKey>('landing');
  const [user, setUser] = useState<User | null>(null);
  const [profile, setProfile] = useState<UserProfile>(() => loadLocal('nurj-profile-v2', DEFAULT_PROFILE));
  const [usage, setUsage] = useState<UsageStatus>(EMPTY_USAGE);
  const [history, setHistory] = useState<PromptHistoryItem[]>([]);
  const [authReady, setAuthReady] = useState(!isSupabaseConfigured);
  const [guestMode, setGuestMode] = useState(() => loadLocal('nurj-guest-v2', false));
  const [toast, setToast] = useState<string | null>(null);
  const [sidebarCompact, setSidebarCompact] = useState(false);
  const [mobileMenu, setMobileMenu] = useState(false);
  useDismiss(mobileMenu, () => setMobileMenu(false));
  useEffect(() => {
    // Close the phone menu if the screen grows into the desktop layout, so it
    // never stays open (and locking the page) where it can't be seen.
    if (typeof window.matchMedia !== 'function') return undefined;
    const wide = window.matchMedia('(min-width: 821px)');
    const onChange = () => { if (wide.matches) setMobileMenu(false); };
    wide.addEventListener('change', onChange);
    return () => wide.removeEventListener('change', onChange);
  }, []);
  const [paymentBusy, setPaymentBusy] = useState<PlanKey | 'business_addon' | null>(null);
  const [transferPlan, setTransferPlan] = useState<'builder' | 'operator' | 'business_addon' | null>(null);
  const [online, setOnline] = useState(() => (typeof navigator === 'undefined' ? true : navigator.onLine));
  const [dataSaver, setDataSaver] = useState(() => loadLocal<boolean>('nurj-data-saver', false));
  const [pendingReference, setPendingReference] = useState<string | null>(null);
  const [verifyState, setVerifyState] = useState<'idle' | 'verifying' | 'failed'>('idle');
  const [synced, setSynced] = useState(false);
  const [isAdmin, setIsAdmin] = useState(false);
  const [insights, setInsights] = useState<SectorInsights | null>(null);
  const [consented, setConsented] = useState(() => loadLocal<string>('nurj-consent', '') === LEGAL_VERSION);
  const legalKey = legalFromPath(window.location.pathname);

  const inApp = !['landing', 'quiz', 'result', 'upgrade'].includes(screen);

  const notify = useCallback((message: string) => {
    setToast(message);
    window.setTimeout(() => setToast(null), 2800);
  }, []);

  const initialSyncDone = useRef(false);
  const pendingIntent = useRef<ScreenKey | null>(null);

  const syncStatus = useCallback(async (options: { redirect?: boolean } = {}) => {
    if (!user) return;
    try {
      const status = await api.status();

      // Carry anything the guest already told us into the new account instead
      // of throwing it away and making them redo the signal scan.
      const local = loadLocal<UserProfile>('nurj-profile-v2', DEFAULT_PROFILE);
      const carriedStage = status.profile.stage ?? local.stage;
      const merged: UserProfile = {
        ...status.profile,
        stage: carriedStage,
        business_description: status.profile.business_description ?? local.business_description,
        target_customer: status.profile.target_customer ?? local.target_customer,
        business_category: status.profile.business_category ?? local.business_category,
        onboarding_complete: status.profile.onboarding_complete || Boolean(carriedStage),
      };

      setProfile(merged);
      setIsAdmin(Boolean(status.admin));
      setInsights(status.insights ?? null);
      setUsage(status.usage);
      setHistory(status.history);
      localStorage.setItem('nurj-profile-v2', JSON.stringify(merged));

      const carriedSomething =
        merged.stage !== status.profile.stage ||
        merged.onboarding_complete !== status.profile.onboarding_complete ||
        merged.business_description !== status.profile.business_description ||
        merged.target_customer !== status.profile.target_customer;

      if (carriedSomething && supabase) {
        const { error } = await supabase
          .from('profiles')
          .update({
            stage: merged.stage,
            business_description: merged.business_description,
            target_customer: merged.target_customer,
            business_category: merged.business_category,
            onboarding_complete: merged.onboarding_complete,
            updated_at: new Date().toISOString(),
          })
          .eq('id', status.profile.id);
        if (error) console.error('[nurj] could not persist carried guest context', error.message);
      }

      // Only steer the user on the first sync. Background refreshes must never
      // yank someone out of the screen they are working in.
      if (options.redirect ?? !initialSyncDone.current) {
        const intent = pendingIntent.current;
        pendingIntent.current = null;
        setScreen(intent ?? (merged.onboarding_complete ? 'home' : 'quiz'));
      }
      initialSyncDone.current = true;

      // The landing-page tick is the user's agreement; record it on the
      // account the first time they sign in. Otherwise ConsentGate asks.
      if (merged.terms_version !== LEGAL_VERSION && loadLocal<string>('nurj-consent', '') === LEGAL_VERSION) {
        try {
          const accepted = await api.acceptTerms(LEGAL_VERSION);
          setProfile((current) => ({ ...current, ...accepted }));
        } catch (consentError) {
          console.error('[nurj] could not record consent', consentError);
        }
      }
      setSynced(true);
    } catch (error) {
      notify(error instanceof Error ? error.message : 'Could not load your workspace.');
    }
  }, [notify, user]);

  // Tracked links and "where did you hear": saved once the person signs in.
  useEffect(() => { captureRef(); }, []);
  useEffect(() => {
    if (!supabase || !user) return undefined;
    const client = supabase;
    const userId = user.id;
    const run = () => {
      void syncAttribution(client, userId, profile).then((saved) => {
        if (saved) setProfile((current) => ({ ...current, ...saved }));
      });
    };
    run();
    window.addEventListener(ATTRIBUTION_EVENT, run);
    return () => window.removeEventListener(ATTRIBUTION_EVENT, run);
  }, [user, profile.referral_source, profile.heard_from]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!supabase) return;

    void supabase.auth.getSession().then(({ data }) => {
      setUser(data.session?.user ?? null);
      setAuthReady(true);
    });

    const { data } = supabase.auth.onAuthStateChange((_event, session) => {
      setUser(session?.user ?? null);
      setAuthReady(true);
    });

    return () => data.subscription.unsubscribe();
  }, []);

  useEffect(() => {
    if (user) void syncStatus();
  }, [syncStatus, user]);

  useEffect(() => {
    localStorage.setItem('nurj-profile-v2', JSON.stringify(profile));
  }, [profile]);

  useEffect(() => {
    localStorage.setItem('nurj-guest-v2', JSON.stringify(guestMode));
  }, [guestMode]);

  // Roadmap feature 18: offline awareness and a low-data mode.
  useEffect(() => {
    const update = () => setOnline(navigator.onLine);
    window.addEventListener('online', update);
    window.addEventListener('offline', update);
    return () => {
      window.removeEventListener('online', update);
      window.removeEventListener('offline', update);
    };
  }, []);

  useEffect(() => {
    localStorage.setItem('nurj-data-saver', JSON.stringify(dataSaver));
    document.body.classList.toggle('data-saver', dataSaver);
  }, [dataSaver]);

  // Re-sync when the user comes back to the tab. Plan changes activated by the
  // Paystack webhook now show up without a manual reload.
  useEffect(() => {
    if (!user) return;
    const refresh = () => {
      if (document.visibilityState !== 'visible') return;
      void syncStatus({ redirect: false });
    };
    window.addEventListener('focus', refresh);
    document.addEventListener('visibilitychange', refresh);
    return () => {
      window.removeEventListener('focus', refresh);
      document.removeEventListener('visibilitychange', refresh);
    };
  }, [syncStatus, user]);

  const runVerification = useCallback(
    async (reference: string) => {
      setVerifyState('verifying');
      // Paystack settlement and our own webhook can both lag the redirect.
      // Retry with backoff instead of failing the customer on attempt one.
      const delays = [0, 2000, 4000, 8000, 15000];
      for (const wait of delays) {
        if (wait) await new Promise((resolve) => window.setTimeout(resolve, wait));
        try {
          const result = await api.verifyPayment(reference);
          window.history.replaceState({}, '', window.location.pathname);
          localStorage.removeItem('nurj-pending-reference');
          setPendingReference(null);
          setVerifyState('idle');
          notify(result.needs_refund
            ? result.reason ?? 'That payment could not be applied, so we will refund it within 2 working days.'
            : result.plan === 'business_addon' ? 'Your extra business slot is now active.' : `${result.plan === 'builder' ? 'Builder' : 'Operator'} is now active.`);
          await syncStatus({ redirect: false });
          return;
        } catch {
          // keep trying
        }
      }
      setVerifyState('failed');
    },
    [notify, syncStatus],
  );

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const fromUrl = params.get('reference') ?? params.get('trxref');
    // A reference stored before redirect survives a lost callback URL, a
    // different browser, or a phone that ran out of data mid-checkout.
    const stored = loadLocal<string | null>('nurj-pending-reference', null);
    const reference = fromUrl ?? stored;
    if (!reference) return;
    setPendingReference(reference);
    if (!user) return;
    void runVerification(reference);
  }, [runVerification, user]);

  async function signIn() {
    if (!supabase) {
      notify('Add your Supabase environment variables to enable Google sign-in.');
      return;
    }
    const { error } = await supabase.auth.signInWithOAuth({
      provider: 'google',
      options: { redirectTo: window.location.origin },
    });
    if (error) notify(error.message);
  }

  async function signOut() {
    await supabase?.auth.signOut();
    setUser(null);
    setGuestMode(false);
    setProfile(DEFAULT_PROFILE);
    setUsage(EMPTY_USAGE);
    setHistory([]);
    setScreen('landing');
  }

  function startGuest() {
    setGuestMode(true);
    setScreen('quiz');
  }

  async function completeQuiz(stageKey: StageKey, details: { business: string; customer: string }) {
    const business = details.business.trim();
    const customer = details.customer.trim();
    const nextProfile: UserProfile = {
      ...profile,
      id: user?.id ?? 'guest',
      display_name: user?.user_metadata.full_name ?? profile.display_name ?? 'Builder',
      stage: stageKey,
      // Blank means "not told us yet" — keep whatever was already saved.
      business_description: business || profile.business_description,
      target_customer: customer || profile.target_customer,
      business_category: business ? classifyBusiness(business) : profile.business_category,
      onboarding_complete: true,
      momentum_score: 24,
    };
    setProfile(nextProfile);

    if (user && supabase) {
      const { error } = await supabase.from('profiles').upsert({
        id: user.id,
        display_name: nextProfile.display_name,
        stage: stageKey,
        ...(business ? { business_description: business, business_category: classifyBusiness(business) } : {}),
        ...(customer ? { target_customer: customer } : {}),
        onboarding_complete: true,
        momentum_score: 24,
        updated_at: new Date().toISOString(),
      });
      if (error) notify(error.message);
    }

    setScreen('result');
  }

  async function beginPayment(plan: 'builder' | 'operator' | 'business_addon') {
    if (!BILLING_LIVE) { notify('Paid plans open soon. Free stays free.'); return; }
    if (!user) {
      // Remember why they were signing in, so OAuth returns them to checkout
      // instead of dumping them on the dashboard with the intent lost.
      pendingIntent.current = 'upgrade';
      notify('Sign in to activate your plan.');
      await signIn();
      return;
    }
    if (TRANSFER_LIVE) {
      setTransferPlan(plan);
      return;
    }
    setPaymentBusy(plan);
    try {
      const checkout = await api.initializePayment(plan);
      localStorage.setItem('nurj-pending-reference', JSON.stringify(checkout.reference));
      window.location.assign(checkout.authorization_url);
    } catch (error) {
      notify(error instanceof Error ? error.message : 'Checkout could not be started.');
      setPaymentBusy(null);
    }
  }

  if (legalKey) {
    return <LegalPage docKey={legalKey} />;
  }

  if (!authReady) {
    return <LoadingScreen />;
  }

  function giveConsent(value: boolean) {
    setConsented(value);
    if (value) localStorage.setItem('nurj-consent', JSON.stringify(LEGAL_VERSION));
    else localStorage.removeItem('nurj-consent');
  }

  const needsConsent = Boolean(user) && synced && profile.terms_version !== LEGAL_VERSION;

  return (
    <MotionConfig reducedMotion={dataSaver ? 'always' : 'user'}>
    <div className="app-root">
      {!dataSaver && <Ambient />}
      {!online && <div className="offline-banner" role="status"><WifiOff size={15} /> You are offline. Saved prompts, playbooks and calculators still work. Connect to generate.</div>}
      {pendingReference && verifyState !== 'idle' && (
        <PaymentBanner
          state={verifyState}
          onRetry={() => void runVerification(pendingReference)}
          onDismiss={() => {
            localStorage.removeItem('nurj-pending-reference');
            setPendingReference(null);
            setVerifyState('idle');
          }}
        />
      )}
      {transferPlan && (
        <TransferCheckout
          plan={transferPlan}
          onClose={() => setTransferPlan(null)}
          onActivated={(label) => {
            notify(`${label} is now active.`);
            void syncStatus({ redirect: false });
          }}
        />
      )}
      <AnimatePresence mode="wait">
        {screen === 'landing' && (
          <Page key="landing">
            <Landing onSignIn={signIn} onGuest={startGuest} configured={isSupabaseConfigured} consented={consented} onConsent={giveConsent} />
          </Page>
        )}
        {screen === 'quiz' && (
          <Page key="quiz">
            <Quiz onComplete={completeQuiz} onBack={() => setScreen('landing')} initialBusiness={profile.business_description ?? ''} initialCustomer={profile.target_customer ?? ''} />
          </Page>
        )}
        {screen === 'result' && (
          <Page key="result">
            <ResultScreen stageKey={profile.stage ?? 'launch'} onContinue={() => setScreen('home')} />
          </Page>
        )}
        {screen === 'upgrade' && (
          <Page key="upgrade">
            <Upgrade
              currentPlan={profile.plan}
              busy={paymentBusy === 'business_addon' ? null : paymentBusy}
              userId={user?.id ?? null}
              onBack={() => setScreen('home')}
              onChoose={beginPayment}
            />
          </Page>
        )}
        {inApp && (
          <Page key="workspace">
            <WorkspaceShell
              screen={screen}
              setScreen={setScreen}
              profile={profile}
              user={user}
              compact={sidebarCompact}
              onCompact={() => setSidebarCompact((value) => !value)}
              mobileMenu={mobileMenu}
              setMobileMenu={setMobileMenu}
              onSignOut={signOut}
              isAdmin={isAdmin}
            >
              {screen === 'home' && (
                <Dashboard
                  profile={profile}
                  usage={usage}
                  history={history}
                  userId={user?.id ?? null}
                  onNavigate={setScreen}
                  onProfile={setProfile}
                  notify={notify}
                  insights={insights}
                />
              )}
              {screen === 'generate' && (
                <PromptStudio
                  profile={profile}
                  usage={usage}
                  authenticated={Boolean(user)}
                  userId={user?.id ?? null}
                  onUsage={setUsage}
                  onHistory={(item) => setHistory((items) => [item, ...items])}
                  onProfile={setProfile}
                  onUpgrade={() => setScreen('upgrade')}
                  onSignIn={signIn}
                  notify={notify}
                  insights={insights}
                />
              )}
              {screen === 'enhance' && (
                <Enhancer
                  profile={profile}
                  usage={usage}
                  authenticated={Boolean(user)}
                  userId={user?.id ?? null}
                  onUsage={setUsage}
                  onUpgrade={() => setScreen('upgrade')}
                  notify={notify}
                />
              )}
              {screen === 'guides' && <Guides stageKey={profile.stage ?? 'launch'} plan={profile.plan} onUpgrade={() => setScreen('upgrade')} />}
              {screen === 'history' && <HistoryScreen history={history} notify={notify} />}
              {screen === 'admin' && isAdmin && <Suspense fallback={<ScreenLoading />}><AdminConsole notify={notify} /></Suspense>}
              {screen === 'library' && (
                <LibraryScreen profile={profile} usage={usage} userId={user?.id ?? null} notify={notify} onUpgrade={() => setScreen('upgrade')}
                  onUsage={(remaining) => setUsage((current) => ({ ...current, prompt: { ...current.prompt, used: current.prompt.used + 1, remaining } }))} />
              )}
              {screen === 'tools' && (
                <ToolsScreen profile={profile} usage={usage} authenticated={Boolean(user)} notify={notify}
                  onUsage={(remaining) => setUsage((current) => ({ ...current, prompt: { ...current.prompt, used: current.prompt.used + 1, remaining } }))} />
              )}
              {screen === 'account' && (
                <Account
                  profile={profile}
                  user={user}
                  onDeleted={signOut}
                  onBuySlot={() => void beginPayment('business_addon')}
                  buyingSlot={paymentBusy === 'business_addon'}
                  onSwitched={() => void syncStatus({ redirect: false })}
                  dataSaver={dataSaver}
                  onDataSaver={setDataSaver}
                  onProfile={setProfile}
                  onUpgrade={() => setScreen('upgrade')}
                  notify={notify}
                />
              )}
            </WorkspaceShell>
          </Page>
        )}
      </AnimatePresence>
      {needsConsent && (
        <ConsentGate
          onSignOut={signOut}
          onAccept={async () => {
            try {
              const accepted = await api.acceptTerms(LEGAL_VERSION);
              giveConsent(true);
              setProfile((current) => ({ ...current, ...accepted }));
            } catch (error) {
              notify(error instanceof Error ? error.message : 'Your agreement could not be saved.');
            }
          }}
        />
      )}
      <AnimatePresence>{toast && <Toast message={toast} />}</AnimatePresence>
    </div>
    </MotionConfig>
  );
}

function Page({ children }: { children: React.ReactNode }) {
  return (
    <motion.div
      initial={{ opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0, y: -6 }}
      transition={{ duration: 0.3, ease: [0.22, 0.8, 0.32, 1] }}
      className="page-motion"
    >
      {children}
    </motion.div>
  );
}

function Ambient() {
  return (
    <div className="ambient" aria-hidden="true">
      <div className="ambient-orb ambient-orb-gold" />
      <div className="ambient-orb ambient-orb-lime" />
      <div className="ambient-grid" />
      <div className="noise" />
    </div>
  );
}

function Brand({ compact = false }: { compact?: boolean }) {
  return (
    <div className="brand">
      <div className="brand-mark">N</div>
      {!compact && (
        <div>
          <strong>NURJ</strong>
          <span>Business intelligence</span>
        </div>
      )}
    </div>
  );
}

function Landing({
  onSignIn,
  onGuest,
  configured,
  consented,
  onConsent,
}: {
  onSignIn: () => void;
  onGuest: () => void;
  configured: boolean;
  consented: boolean;
  onConsent: (value: boolean) => void;
}) {
  const [nudge, setNudge] = useState(false);
  const guard = (action: () => void) => () => {
    if (!consented) {
      setNudge(true);
      return;
    }
    action();
  };

  return (
    <main className="landing-shell">
      <nav className="landing-nav">
        <Brand />
        <div className="landing-nav-actions">
          <span className="system-status"><i /> Systems ready</span>
          <button className="button button-ghost button-small" onClick={guard(onSignIn)}>Sign in</button>
        </div>
      </nav>

      <section className="hero">
        <div className="hero-copy">
          <div className="signal-pill"><Orbit size={14} /> Built for how Nigerian businesses actually move</div>
          <h1>Build the business.<br /><em>Not just the prompt.</em></h1>
          <p>
            Nurj reads where your business is, identifies the constraint, and turns your next move into precise AI execution.
          </p>
          <div className="hero-actions">
            <button className="button button-primary" onClick={guard(onGuest)}>
              Run my signal scan <ArrowRight size={17} />
            </button>
            <button className="button button-secondary" onClick={guard(onSignIn)}>
              Continue with Google
            </button>
          </div>
          <ConsentCheckbox checked={consented} onChange={(value) => { onConsent(value); if (value) setNudge(false); }} />
          {nudge && !consented && <p className="consent-nudge" role="alert">Tick the box to agree to the Terms and Privacy Policy first.</p>}
          <p className="hero-microcopy">
            <ShieldCheck size={14} /> Five questions. One clear move. No credit card.
            {!configured && <span className="demo-note"> Demo mode is active until Supabase is configured.</span>}
          </p>
        </div>

        <div className="hero-product">
          <div className="product-window">
            <div className="window-topbar">
              <div className="window-dots"><i /><i /><i /></div>
              <span>nurj / command</span>
              <div className="live-chip"><i /> live</div>
            </div>
            <div className="window-body">
              <div className="mini-sidebar">
                <Brand compact />
                {[Command, WandSparkles, BookOpen, BarChart3].map((Icon, index) => (
                  <span className={index === 0 ? 'active' : ''} key={index}><Icon size={17} /></span>
                ))}
              </div>
              <div className="mini-dashboard">
                <div className="mini-head">
                  <div><small>Monday signal</small><h3>One move. Done properly.</h3></div>
                  <div className="score-ring">38</div>
                </div>
                <div className="command-card-preview">
                  <div className="preview-label"><Zap size={13} /> Highest-leverage move</div>
                  <h4>Send five specific outreach messages.</h4>
                  <p>Not more content. Not a new logo. Start five buyer conversations.</p>
                  <button>Generate execution prompt <ArrowRight size={14} /></button>
                </div>
                <div className="mini-grid">
                  <div><small>Stage</small><strong>Launch</strong><span>2 of 4</span></div>
                  <div><small>Focus</small><strong>Pipeline</strong><span>5 outreaches</span></div>
                  <div><small>Momentum</small><strong>+12%</strong><span>This week</span></div>
                </div>
                <div className="prompt-stream">
                  <span className="ai-symbol"><Sparkles size={15} /></span>
                  <p><b>Nurj is shaping the prompt</b><br />Adding buyer context, Nigerian market dynamics and a concrete close…</p>
                  <i />
                </div>
              </div>
            </div>
          </div>
        </div>
      </section>

      <section className="capability-strip">
        {[
          ['01', 'Signal scan', 'Find your actual growth stage in five questions.'],
          ['02', 'Prompt studio', 'Translate business context into precise AI instructions.'],
          ['03', 'Playbooks', 'Learn only what matters at your current stage.'],
          ['04', 'Momentum layer', 'Keep the next move visible and measurable.'],
        ].map(([number, title, description]) => (
          <article key={number}>
            <span>{number}</span><h3>{title}</h3><p>{description}</p>
          </article>
        ))}
      </section>

      <section className="future-statement">
        <div className="future-line" />
        <p>Less AI theatre. More commercial movement.</p>
        <div className="future-line" />
      </section>
      <LegalLinks />
    </main>
  );
}

function Quiz({
  onComplete,
  onBack,
  initialBusiness,
  initialCustomer,
}: {
  onComplete: (stage: StageKey, details: { business: string; customer: string }) => void;
  onBack: () => void;
  initialBusiness: string;
  initialCustomer: string;
}) {
  const [index, setIndex] = useState(0);
  const [scores, setScores] = useState<number[]>([]);
  const [finishedStage, setFinishedStage] = useState<StageKey | null>(null);
  const [business, setBusiness] = useState(initialBusiness);
  const [customer, setCustomer] = useState(initialCustomer);
  const question = QUIZ[index];

  function answer(value: number) {
    const nextScores = [...scores, value];
    if (index === QUIZ.length - 1) {
      setFinishedStage(assignStage(nextScores).key);
      return;
    }
    setScores(nextScores);
    setIndex((valueIndex) => valueIndex + 1);
  }

  function back() {
    if (finishedStage) {
      setFinishedStage(null);
      return;
    }
    if (index === 0) return onBack();
    setIndex((valueIndex) => valueIndex - 1);
    setScores((values) => values.slice(0, -1));
  }

  if (finishedStage) {
    return (
      <main className="focus-shell">
        <div className="focus-top"><Brand /><span>Your business</span></div>
        <div className="quiz-progress"><i style={{ width: '100%' }} /></div>
        <form
          className="quiz-card"
          onSubmit={(event) => {
            event.preventDefault();
            onComplete(finishedStage, { business, customer });
          }}
        >
          <button type="button" className="icon-button" onClick={back} aria-label="Back"><ArrowLeft size={18} /></button>
          <h1>Tell Nurj about your business.</h1>
          <p>Both are optional here and you can change them any time in Settings. They only pre-fill your prompts; you can still edit them every time.</p>
          <div className="form-grid">
            <label className="full"><span>Your business</span><textarea className="field" value={business} maxLength={800} onChange={(event) => setBusiness(event.target.value)} placeholder="A one-person brand identity studio for Nigerian fashion businesses" /></label>
            <label className="full"><span>Target audience</span><textarea className="field" value={customer} maxLength={800} onChange={(event) => setCustomer(event.target.value)} placeholder="Founder-led fashion brands in Lagos selling through Instagram" /></label>
            <label className="full"><span>Where did you hear about Nurj? (optional)</span>
              <select className="field" defaultValue="" onChange={(event) => setHeardFrom(event.target.value)}>
                <option value="" disabled>Choose one</option>
                {HEARD_OPTIONS.map((option) => <option key={option} value={option}>{option}</option>)}
              </select>
            </label>
          </div>
          <div className="canvas-footer">
            <button type="button" className="button button-ghost" onClick={() => onComplete(finishedStage, { business: '', customer: '' })}>Skip for now</button>
            <button className="button button-primary">Continue <ArrowRight size={16} /></button>
          </div>
        </form>
      </main>
    );
  }

  return (
    <main className="focus-shell">
      <div className="focus-top"><Brand /><span>Signal scan · {index + 1}/{QUIZ.length}</span></div>
      <div className="quiz-progress"><i style={{ width: `${((index + 1) / QUIZ.length) * 100}%` }} /></div>
      <section className="quiz-card">
        <button className="icon-button" onClick={back} aria-label="Back"><ArrowLeft size={18} /></button>
        <div className="quiz-number">0{index + 1}</div>
        <h1>{question.question}</h1>
        <p>{question.helper}</p>
        <div className="quiz-options">
          {question.options.map((option, optionIndex) => (
            <motion.button
              whileTap={{ scale: 0.985 }}
              onClick={() => answer(option.value)}
              key={option.label}
            >
              <span>{String.fromCharCode(65 + optionIndex)}</span>
              {option.label}
              <ArrowRight size={16} />
            </motion.button>
          ))}
        </div>
      </section>
    </main>
  );
}

function ResultScreen({ stageKey, onContinue }: { stageKey: StageKey; onContinue: () => void }) {
  const stage = STAGES[stageKey];
  return (
    <main className="focus-shell result-shell">
      <div className="focus-top"><Brand /><span>Signal acquired</span></div>
      <section className="result-card">
        <div className="stage-orbit"><div><span>Stage {stage.number}</span><strong>{stage.label}</strong></div></div>
        <div className="result-copy">
          <span className="eyebrow">{stage.eyebrow}</span>
          <h1>Your business is in its <em>{stage.label}</em> era.</h1>
          <p>{stage.description}</p>
          <blockquote>{stage.signal}</blockquote>
          <div className="first-move">
            <span><Zap size={15} /> Your next move</span>
            <strong>{stage.firstMove}</strong>
            <small>Success signal: {stage.metric}</small>
          </div>
          <button className="button button-primary" onClick={onContinue}>Open my command centre <ArrowRight size={17} /></button>
        </div>
      </section>
    </main>
  );
}

function WorkspaceShell({
  children,
  screen,
  setScreen,
  profile,
  user,
  compact,
  onCompact,
  mobileMenu,
  setMobileMenu,
  onSignOut,
  isAdmin = false,
}: {
  children: React.ReactNode;
  screen: ScreenKey;
  setScreen: (screen: ScreenKey) => void;
  profile: UserProfile;
  user: User | null;
  compact: boolean;
  onCompact: () => void;
  mobileMenu: boolean;
  setMobileMenu: (open: boolean) => void;
  onSignOut: () => void;
  isAdmin?: boolean;
}) {
  return (
    <div className={`workspace ${compact ? 'sidebar-compact' : ''}`}>
      <aside className={`sidebar ${mobileMenu ? 'mobile-open' : ''}`}>
        <div className="sidebar-head"><Brand compact={compact} /><button className="desktop-collapse" onClick={onCompact}><PanelLeftClose size={17} /></button></div>
        <nav className="sidebar-nav">
          {NAV_ITEMS.map(({ screen: itemScreen, label, icon: Icon }) => (
            <button
              className={screen === itemScreen ? 'active' : ''}
              onClick={() => { setScreen(itemScreen); setMobileMenu(false); }}
              key={itemScreen}
              title={compact ? label : undefined}
            >
              <Icon size={19} /><span>{label}</span>{screen === itemScreen && <i />}
            </button>
          ))}
        </nav>
        <div className="sidebar-stage">
          <div className="stage-mini-orbit">{STAGES[profile.stage ?? 'launch'].number}</div>
          {!compact && <div><small>Current stage</small><strong>{STAGES[profile.stage ?? 'launch'].label}</strong></div>}
        </div>
        <div className="sidebar-bottom">
          {isAdmin && <button className={screen === 'admin' ? 'active' : ''} onClick={() => { setScreen('admin'); setMobileMenu(false); }}><BarChart3 size={19} /><span>Admin</span></button>}
          <button onClick={() => { setScreen('account'); setMobileMenu(false); }}><CircleUserRound size={19} /><span>{user ? 'Account' : 'Guest profile'}</span></button>
          <button onClick={onSignOut}><LogOut size={19} /><span>{user ? 'Sign out' : 'Exit guest'}</span></button>
        </div>
      </aside>
      {mobileMenu && <button className="mobile-scrim" onClick={() => setMobileMenu(false)} aria-label="Close menu" />}
      <section className="workspace-main">
        <header className="app-header">
          <button className="mobile-menu-button" onClick={() => setMobileMenu(true)}><Menu size={20} /></button>
          <div className="app-header-context">
            <span>{NAV_ITEMS.find((item) => item.screen === screen)?.label ?? (screen === 'admin' ? 'Admin' : 'Account')}</span>
            <i />
            <small>{profile.plan === 'free' ? 'Free workspace' : `${profile.plan} active`}</small>
          </div>
          <button className="avatar-button" onClick={() => setScreen('account')}>
            {(profile.display_name ?? user?.email ?? 'N').slice(0, 1).toUpperCase()}
          </button>
        </header>
        <div className="workspace-content">{children}</div>
        <nav className="mobile-bottom-nav">
          {NAV_ITEMS.slice(0, 4).map(({ screen: itemScreen, label, icon: Icon }) => (
            <button className={screen === itemScreen ? 'active' : ''} onClick={() => setScreen(itemScreen)} key={itemScreen}>
              <Icon size={19} /><span>{label}</span>
            </button>
          ))}
        </nav>
      </section>
    </div>
  );
}

function Dashboard({
  profile,
  usage,
  history,
  userId,
  onNavigate,
  onProfile,
  notify,
  insights,
}: {
  profile: UserProfile;
  usage: UsageStatus;
  history: PromptHistoryItem[];
  userId: string | null;
  onNavigate: (screen: ScreenKey) => void;
  onProfile: (profile: UserProfile) => void;
  notify: (message: string) => void;
  insights?: SectorInsights | null;
}) {
  const stage = STAGES[profile.stage ?? 'launch'];
  const [completed, setCompleted] = useState<number[]>(() => loadLocal('nurj-actions-v2', []));
  const firstName = profile.display_name?.split(' ')[0] ?? 'Builder';
  const stageKey = profile.stage ?? 'launch';

  // action_progress existed in the schema, fully secured, and was never used.
  // Progress now survives a new phone or a cleared browser.
  useEffect(() => {
    if (!userId || !supabase) return;
    let cancelled = false;
    void supabase
      .from('action_progress')
      .select('action_key, completed')
      .eq('user_id', userId)
      .then(({ data, error }) => {
        if (cancelled || error || !data) return;
        const indexes = data
          .filter((row) => row.completed && String(row.action_key).startsWith(`${stageKey}:`))
          .map((row) => Number(String(row.action_key).split(':')[1]))
          .filter((value) => Number.isInteger(value));
        setCompleted(indexes);
        localStorage.setItem('nurj-actions-v2', JSON.stringify(indexes));
      });
    return () => {
      cancelled = true;
    };
  }, [stageKey, userId]);

  function toggleAction(index: number) {
    const isDone = completed.includes(index);
    const next = isDone ? completed.filter((item) => item !== index) : [...completed, index];
    setCompleted(next);
    localStorage.setItem('nurj-actions-v2', JSON.stringify(next));
    onProfile({ ...profile, momentum_score: Math.min(100, 24 + next.length * 13) });

    if (userId && supabase) {
      void supabase
        .from('action_progress')
        .upsert(
          {
            user_id: userId,
            action_key: `${stageKey}:${index}`,
            completed: !isDone,
            completed_at: !isDone ? new Date().toISOString() : null,
            updated_at: new Date().toISOString(),
          },
          { onConflict: 'user_id,action_key' },
        )
        .then(({ error }) => {
          if (error) console.error('[nurj] action progress not saved', error.message);
        });
    }
  }

  return (
    <div className="screen-stack">
      <section className="screen-heading dashboard-heading">
        <div><span className="eyebrow">Command centre</span><h1>Good morning, {firstName}.</h1><p>Protect the move that creates the next commercial signal.</p></div>
        <div className="date-chip"><span>Week 01</span><strong>Momentum cycle</strong></div>
      </section>

      <PlanExpiryNotice plan={profile.plan} expiresAt={profile.plan_expires_at} onUpgrade={() => onNavigate('upgrade')} />

      <section className="dashboard-command-grid">
        <article className="primary-command-card">
          <div className="command-topline"><span><Zap size={14} /> Highest-leverage move</span><small>Today</small></div>
          <h2>{stage.firstMove}</h2>
          <p>{stage.signal}</p>
          <div className="command-actions">
            <button className="button button-primary" onClick={() => onNavigate('generate')}>Build the execution prompt <ArrowRight size={16} /></button>
            <span>Success: {stage.metric}</span>
          </div>
        </article>
        <article className="momentum-card">
          <div className="momentum-orbit" style={{ '--score': `${profile.momentum_score * 3.6}deg` } as React.CSSProperties}>
            <div><strong>{profile.momentum_score}</strong><span>momentum</span></div>
          </div>
          <div><span className="eyebrow">Weekly signal</span><h3>{profile.momentum_score < 40 ? 'Build the rhythm' : 'Momentum is forming'}</h3><p>Complete focused actions to strengthen the signal.</p></div>
        </article>
      </section>

      <section className="metric-grid">
        <Metric icon={Layers3} label="Business stage" value={stage.label} foot={`Stage ${stage.number} of 4`} />
        <Metric icon={WandSparkles} label="Prompts today" value={`${usage.prompt.used}/${usage.prompt.limit ?? '∞'}`} foot="Server-tracked usage" />
        <Metric icon={BrainCircuit} label="Enhancements" value={`${usage.enhance.used}/${usage.enhance.limit ?? '∞'}`} foot="Clarity upgrades" />
        <Metric icon={TrendingUp} label="Primary focus" value={stage.eyebrow} foot="Until the signal changes" />
      </section>

      <section className="dashboard-lower-grid">
        <article className="panel action-panel">
          <div className="panel-title"><div><span className="eyebrow">This week</span><h3>Three moves, in order.</h3></div><span>{completed.length}/3 done</span></div>
          <div className="action-list">
            {stage.actions.map((action, index) => (
              <button className={completed.includes(index) ? 'done' : ''} onClick={() => toggleAction(index)} key={action}>
                <span className="check-box">{completed.includes(index) && <Check size={14} />}</span>
                <div><small>0{index + 1}</small><strong>{action}</strong></div>
                <ArrowRight size={15} />
              </button>
            ))}
          </div>
        </article>
        <article className="panel recent-panel">
          <div className="panel-title"><div><span className="eyebrow">Recent intelligence</span><h3>Your latest work</h3></div><button onClick={() => onNavigate('history')}>View all</button></div>
          {history.length ? (
            <div className="recent-list">
              {history.slice(0, 3).map((item) => (
                <div key={item.id}><span>{item.kind === 'generated' ? <WandSparkles size={15} /> : <BrainCircuit size={15} />}</span><div><strong>{item.title}</strong><small>{new Date(item.created_at).toLocaleDateString('en-NG', { day: 'numeric', month: 'short' })}</small></div></div>
              ))}
            </div>
          ) : (
            <div className="empty-state compact"><Sparkles size={22} /><strong>Your intelligence trail starts here.</strong><p>Generate a prompt and it will appear in this workspace.</p></div>
          )}
        </article>
      </section>

      <SectorInsightsCard insights={insights} onUseGoal={() => onNavigate('generate')} />
      <WinLog userId={userId} businessId={profile.active_business_id} plan={profile.plan} notify={notify} />
    </div>
  );
}

function Metric({ icon: Icon, label, value, foot }: { icon: LucideIcon; label: string; value: string; foot: string }) {
  return <article className="metric-card"><div><Icon size={17} /></div><span>{label}</span><strong>{value}</strong><small>{foot}</small></article>;
}

function PromptStudio({
  profile,
  usage,
  authenticated,
  userId,
  onUsage,
  onHistory,
  onProfile,
  onUpgrade,
  onSignIn,
  notify,
  insights,
}: {
  profile: UserProfile;
  usage: UsageStatus;
  authenticated: boolean;
  insights?: SectorInsights | null;
  userId: string | null;
  onUsage: (usage: UsageStatus) => void;
  onHistory: (item: PromptHistoryItem) => void;
  onProfile: (profile: UserProfile) => void;
  onUpgrade: () => void;
  onSignIn: () => void;
  notify: (message: string) => void;
}) {
  const [step, setStep] = useState(1);
  const [goalId, setGoalId] = useState('');
  const [customGoal, setCustomGoal] = useState('');
  const [business, setBusiness] = useState(profile.business_description ?? '');
  const [customer, setCustomer] = useState(profile.target_customer ?? '');
  const [context, setContext] = useState('');
  const [mentor, setMentor] = useState('');
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<GenerateResult | null>(null);
  const [wall, setWall] = useState<'none' | 'quota' | 'guest'>('none');
  const [historyId, setHistoryId] = useState<string | null>(null);
  const { ask, modal } = useUsageConfirm(usage, profile.plan, notify);

  const selectedGoal = GOALS.find((goal) => goal.id === goalId);
  const goal = goalId === 'custom' ? customGoal : selectedGoal?.label ?? '';
  const overLimit = profile.plan === 'free' && usage.prompt.remaining === 0;
  const category = classifyBusiness(business);

  async function generate(event: FormEvent) {
    event.preventDefault();
    if (!goal.trim() || !business.trim() || !customer.trim()) return;
    if (overLimit) {
      setWall('quota');
      return;
    }
    setBusy(true);
    setStep(3);

    const payload = {
      goal,
      business,
      customer,
      context,
      mentor,
      category,
      stage: profile.stage ?? 'launch',
    };

    try {
      let nextResult: GenerateResult;
      if (authenticated) {
        nextResult = await api.generate(payload);
      } else {
        // One real generation, server-side rate limited by IP. The old path
        // returned a fixed template behind a fake 900ms loader.
        try {
          nextResult = await api.generateGuest(payload);
        } catch (guestError) {
          const message = guestError instanceof Error ? guestError.message : '';
          if (message.toLowerCase().includes('free preview')) {
            setWall('guest');
            setStep(2);
            setBusy(false);
            return;
          }
          // Network or model failure — fall back to the local scaffold rather
          // than showing a stranger nothing at all.
          nextResult = {
            title: `${goal} — execution prompt`,
            prompt: localPrompt({ goal, business, customer, context, mentor, stage: profile.stage ?? 'launch' }),
            why_it_works: 'It gives the AI a specific role, commercial context, a concrete output and a short execution horizon.',
            next_action: 'Copy the prompt into your preferred AI tool and complete the output today.',
            remaining: 0,
          };
        }
      }
      setResult(nextResult);
      onUsage({ ...usage, prompt: { ...usage.prompt, used: usage.prompt.used + 1, remaining: nextResult.remaining } });
      // Business and audience typed here apply to this prompt only. They are
      // written to the saved profile only when the user presses
      // "Save to my profile", never as a side effect of generating.
      onProfile({ ...profile, momentum_score: Math.min(100, profile.momentum_score + 4) });
      const localId = crypto.randomUUID();
      setHistoryId(localId);
      onHistory({
        id: localId,
        kind: 'generated',
        title: nextResult.title,
        goal,
        output: { ...nextResult },
        created_at: new Date().toISOString(),
      });
    } catch (error) {
      notify(error instanceof Error ? error.message : 'Nurj could not generate this prompt.');
      setStep(2);
    } finally {
      setBusy(false);
    }
  }

  const profileDiffers =
    business.trim() !== (profile.business_description ?? '').trim() ||
    customer.trim() !== (profile.target_customer ?? '').trim();
  const [savingProfile, setSavingProfile] = useState(false);

  async function saveToProfile() {
    const nextBusiness = business.trim();
    const nextCustomer = customer.trim();
    if (!nextBusiness || !nextCustomer) {
      notify('Add both your business and target audience to save them.');
      return;
    }
    setSavingProfile(true);
    const nextCategory = classifyBusiness(nextBusiness);
    if (userId && supabase) {
      const { error } = await supabase
        .from('profiles')
        .update({ business_description: nextBusiness, target_customer: nextCustomer, business_category: nextCategory, updated_at: new Date().toISOString() })
        .eq('id', userId);
      if (error) {
        notify(error.message);
        setSavingProfile(false);
        return;
      }
    }
    onProfile({ ...profile, business_description: nextBusiness, target_customer: nextCustomer, business_category: nextCategory });
    notify('Saved to your profile.');
    setSavingProfile(false);
  }

  function reset() {
    setStep(1);
    setGoalId('');
    setCustomGoal('');
    setContext('');
    setMentor('');
    setResult(null);
    setHistoryId(null);
  }

  return (
    <div className="screen-stack studio-screen">
      {modal}
      <section className="screen-heading">
        <div><span className="eyebrow">Prompt studio</span><h1>Turn context into execution.</h1><p>Nurj architects the instruction. Your AI produces the work.</p></div>
        <UsagePill used={usage.prompt.used} limit={usage.prompt.limit} label="prompts today" />
      </section>
      <div className="studio-layout">
        <aside className="studio-steps">
          {[
            [1, 'Outcome', 'Choose the move'],
            [2, 'Context', 'Make it specific'],
            [3, 'Prompt', 'Ready to execute'],
          ].map(([number, title, text]) => (
            <div className={step === number ? 'active' : step > Number(number) ? 'done' : ''} key={number}>
              <span>{step > Number(number) ? <Check size={14} /> : number}</span><div><strong>{title}</strong><small>{text}</small></div>
            </div>
          ))}
          <div className="studio-principle"><Sparkles size={17} /><p><strong>Nurj principle</strong>Specific context creates useful intelligence.</p></div>
        </aside>
        <main className="studio-canvas panel">
          {step === 1 && (
            <div>
              <div className="canvas-heading"><span>Step 01</span><h2>What must move next?</h2><p>Choose one outcome. Precision begins with a single job.</p></div>
              <div className="goal-grid">
                {GOALS.map((goalItem) => {
                  const Icon = ICONS[goalItem.icon] ?? Sparkles;
                  const rate = goalWinRate(insights, goalItem.label);
                  return (
                    <button className={goalId === goalItem.id ? 'selected' : ''} onClick={() => setGoalId(goalItem.id)} key={goalItem.id}>
                      <span><Icon size={19} /></span><strong>{goalItem.label}</strong><p>{goalItem.description}</p>
                      {rate && <small className="goal-rate">{rate.worked_pct}% in your sector said it worked ({rate.reports})</small>}
                      <i><Check size={12} /></i>
                    </button>
                  );
                })}
              </div>
              {goalId === 'custom' && <textarea className="field" value={customGoal} onChange={(event) => setCustomGoal(event.target.value)} placeholder="Describe the exact task, e.g. negotiate a rent increase for my studio without damaging the landlord relationship." />}
              <div className="canvas-footer"><span /><button className="button button-primary" disabled={!goal.trim()} onClick={() => setStep(2)}>Add business context <ArrowRight size={16} /></button></div>
            </div>
          )}

          {step === 2 && (
            <form onSubmit={generate}>
              <div className="canvas-heading"><span>Step 02</span><h2>Make the intelligence yours.</h2><p>Two required details separate a generic template from a commercial tool.</p></div>
              <div className="form-grid">
                <label className="full"><span>Your business <b>required</b></span><input className="field" value={business} maxLength={800} onChange={(event) => setBusiness(event.target.value)} placeholder="A one-person brand identity studio for Nigerian fashion businesses" /><small>{business ? `Detected intelligence segment: ${classifyBusiness(business).replaceAll('_', ' ')}` : 'Describe the business in one clear sentence.'}</small></label>
                <label className="full"><span>Target customer <b>required</b></span><input className="field" value={customer} maxLength={800} onChange={(event) => setCustomer(event.target.value)} placeholder="Founder-led fashion brands in Lagos selling through Instagram" /></label>
                <div className="full profile-save-row">
                  <small>Business and audience edits here apply to this prompt only.</small>
                  {profileDiffers && <button type="button" className="button button-secondary button-small" disabled={savingProfile} onClick={() => void saveToProfile()}>{savingProfile ? 'Saving…' : 'Save to my profile'}</button>}
                </div>
                <div>
                  <label><span>Task context <em>optional · this prompt only</em></span><textarea className="field" value={context} maxLength={1800} autoComplete="off" onChange={(event) => setContext(event.target.value)} placeholder="What is happening, what has been tried, important constraints…" /></label>
                  <SavedSnippets kind="context" value={context} maxLength={1800} userId={userId} onPick={setContext} notify={notify} />
                </div>
                <div>
                  <label><span>Mentors / framework <em>optional · this prompt only</em></span><textarea className="field" value={mentor} maxLength={1500} autoComplete="off" onChange={(event) => setMentor(event.target.value)} placeholder="A framework or expert whose principles are relevant—not an imitation request." /></label>
                  <SavedSnippets kind="mentor" value={mentor} maxLength={1500} userId={userId} onPick={setMentor} notify={notify} />
                </div>
              </div>
              <div className="context-summary"><Gauge size={17} /><div><strong>Context quality</strong><span>{business && customer ? context ? 'High signal' : 'Good foundation' : 'Needs required details'}</span></div><i style={{ width: business && customer ? context ? '92%' : '68%' : '20%' }} /></div>
              {wall === 'quota' && (
                <UpgradeWall
                  title="You have used today's five free prompts."
                  body="Builder removes the daily limit for 30 days. Your saved context and history stay exactly as they are."
                  actionLabel="See Builder"
                  onAction={onUpgrade}
                  onDismiss={() => setWall('none')}
                />
              )}
              {wall === 'guest' && (
                <UpgradeWall
                  title="That was your free preview."
                  body="Sign in with Google to keep generating — the free plan gives you five prompt architectures every day, and your history is saved."
                  actionLabel="Continue with Google"
                  onAction={onSignIn}
                  onDismiss={() => setWall('none')}
                />
              )}
              <div className="canvas-footer"><button type="button" className="button button-ghost" onClick={() => setStep(1)}><ArrowLeft size={16} /> Back</button><button className="button button-primary" disabled={!business.trim() || !customer.trim() || busy}>{overLimit ? (BILLING_LIVE ? 'Upgrade to continue' : 'Daily limit reached') : 'Architect my prompt'} <Sparkles size={16} /></button></div>
            </form>
          )}

          {step === 3 && (
            <div className="result-output">
              <div className="canvas-heading"><span>Step 03</span><h2>{busy ? 'Architecting the prompt…' : result?.title ?? 'Your prompt'}</h2><p>{busy ? 'Structuring role, context, format and constraints.' : 'Ready to copy into ChatGPT or another capable AI.'}</p></div>
              {busy ? <IntelligenceLoader /> : result && (
                <>
                  <div className="prompt-output-box"><div className="output-toolbar"><span><Sparkles size={14} /> Nurj prompt</span><CopyButton text={result.prompt} notify={notify} /></div><pre>{result.prompt}</pre></div>
                  <div className="output-insight-grid"><div><span>Why it works</span><p>{result.why_it_works}</p></div><div><span>Next action</span><p>{result.next_action}</p></div></div>
                  {authenticated && <RunPanel prompt={result.prompt} brief={`Goal: ${goal}\nBusiness: ${business}\nTarget customer: ${customer}\nTask context: ${context}\nMentors / framework: ${mentor}`} historyId={historyId} userId={userId} businessId={profile.active_business_id} ask={ask} notify={notify} onUsage={(remaining) => onUsage({ ...usage, prompt: { ...usage.prompt, used: usage.prompt.used + 1, remaining } })} />}
                  <div className="canvas-footer"><button className="button button-ghost" onClick={reset}>Build another</button><SaveToLibrary prompt={result.prompt} defaultTitle={result.title} source="generated" userId={userId} businessId={profile.active_business_id} notify={notify} /><ShareButton text={result.prompt} title={result.title} /><CopyButton text={result.prompt} notify={notify} primary /></div>
                </>
              )}
            </div>
          )}
        </main>
      </div>
    </div>
  );
}

function Enhancer({
  profile,
  usage,
  authenticated,
  userId,
  onUsage,
  onUpgrade,
  notify,
}: {
  profile: UserProfile;
  usage: UsageStatus;
  authenticated: boolean;
  userId: string | null;
  onUsage: (usage: UsageStatus) => void;
  onUpgrade: () => void;
  notify: (message: string) => void;
}) {
  const [input, setInput] = useState('');
  const [result, setResult] = useState<EnhanceResult | null>(null);
  const [busy, setBusy] = useState(false);
  const overLimit = profile.plan === 'free' && usage.enhance.remaining === 0;

  const [wall, setWall] = useState(false);

  async function enhance() {
    if (!input.trim()) return;
    if (overLimit) {
      setWall(true);
      return;
    }
    setBusy(true);
    try {
      let next: EnhanceResult;
      if (authenticated) {
        next = await api.enhance({ prompt: input, stage: profile.stage ?? 'launch', business: profile.business_description });
      } else {
        await new Promise((resolve) => window.setTimeout(resolve, 850));
        next = {
          title: 'Commercially stronger prompt',
          enhanced_prompt: `You are a commercially-minded strategist with deep experience in the relevant Nigerian market.\n\nBusiness context: [Describe the business, customer and current situation.]\n\nTask: ${input.trim()}\n\nProduce a specific, usable result. State assumptions, avoid generic advice, include an appropriate format, and prioritise the one action most likely to create revenue or validated learning. Use Nigerian context only where relevant. Never invent clients, results, statistics, testimonials or guarantees; if proof is missing, write a placeholder such as [add your real result]. Label targets as goals, never as past results.\n\nEnd with a concrete next step that can be completed within 30 minutes.`,
          diagnosis: 'The original request identifies a task but does not define the role, business context, output structure or success condition.',
          changes: ['Added an expert lens', 'Added missing context placeholders', 'Defined quality constraints', 'Added a concrete execution endpoint'],
          remaining: Math.max(0, (usage.enhance.remaining ?? 3) - 1),
        };
      }
      setResult(next);
      onUsage({ ...usage, enhance: { ...usage.enhance, used: usage.enhance.used + 1, remaining: next.remaining } });
    } catch (error) {
      notify(error instanceof Error ? error.message : 'The prompt could not be enhanced.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="screen-stack">
      <section className="screen-heading"><div><span className="eyebrow">Prompt enhancer</span><h1>Weak in. Precise out.</h1><p>See what the prompt is missing, then rebuild it around the result you need.</p></div><UsagePill used={usage.enhance.used} limit={usage.enhance.limit} label="enhancements" /></section>
      <section className="enhancer-grid">
        <article className="panel enhancer-input">
          <div className="panel-title"><div><span className="eyebrow">Original</span><h3>Paste the prompt as it is.</h3></div><Clipboard size={18} /></div>
          <textarea value={input} onChange={(event) => setInput(event.target.value)} placeholder="e.g. Write a caption for my business…" />
          {wall && (
            <UpgradeWall
              title="You have used today's three free enhancements."
              body="Builder removes the daily limit for 30 days."
              actionLabel="See Builder"
              onAction={onUpgrade}
              onDismiss={() => setWall(false)}
            />
          )}
          <div className="enhancer-controls"><span>{input.length} characters</span><button className="button button-primary" disabled={!input.trim() || busy} onClick={enhance}>{overLimit ? (BILLING_LIVE ? 'Upgrade to continue' : 'Daily limit reached') : busy ? 'Rebuilding…' : 'Enhance prompt'} <Sparkles size={16} /></button></div>
        </article>
        <article className="panel enhancer-output">
          <div className="panel-title"><div><span className="eyebrow">Rebuilt</span><h3>{result?.title ?? 'The stronger version appears here.'}</h3></div>{result && <CopyButton text={result.enhanced_prompt} notify={notify} />}</div>
          {busy ? <IntelligenceLoader /> : result ? (
            <>
              <pre>{result.enhanced_prompt}</pre>
              <div className="diagnosis"><span>Diagnosis</span><p>{result.diagnosis}</p></div>
              <div className="change-list">{result.changes.map((change) => <span key={change}><Check size={13} /> {change}</span>)}</div>
              <div className="canvas-footer"><span /><SaveToLibrary prompt={result.enhanced_prompt} defaultTitle={result.title} source="enhanced" userId={userId} businessId={profile.active_business_id} notify={notify} /></div>
            </>
          ) : <div className="empty-state"><BrainCircuit size={30} /><strong>Clarity begins with contrast.</strong><p>Nurj will show the rebuilt prompt, the diagnosis and every meaningful change.</p></div>}
        </article>
      </section>
    </div>
  );
}

function Guides({ stageKey, plan, onUpgrade }: { stageKey: StageKey; plan: PlanKey; onUpgrade: () => void }) {
  const [activeStage, setActiveStage] = useState(stageKey);
  const [open, setOpen] = useState(0);
  const [reading, setReading] = useState<GuideItem | null>(null);
  return (
    <div className="screen-stack">
      <section className="screen-heading"><div><span className="eyebrow">Stage playbooks</span><h1>Learn at the speed of the constraint.</h1><p>No giant course library. Only the knowledge required for the next stage.</p></div><div className="plan-chip"><BookOpen size={15} /> {plan === 'free' ? 'Free library' : 'Full library'}</div></section>
      <div className="stage-tabs">{Object.values(STAGES).map((item) => <button className={activeStage === item.key ? 'active' : ''} onClick={() => { setActiveStage(item.key); setOpen(0); }} key={item.key}><span>0{item.number}</span>{item.label}</button>)}</div>
      <section className="guide-layout">
        <article className="guide-stage-card"><span>{STAGES[activeStage].eyebrow}</span><h2>{STAGES[activeStage].label}</h2><p>{STAGES[activeStage].description}</p><blockquote>{STAGES[activeStage].signal}</blockquote></article>
        <div className="guide-sections">
          {GUIDES[activeStage].map((section, index) => (
            <article className={`guide-section panel ${open === index ? 'open' : ''}`} key={section.title}>
              <button className="guide-section-head" onClick={() => setOpen(open === index ? -1 : index)}><div><span>0{index + 1}</span><h3>{section.title}</h3><small>{section.items.length} playbooks · {section.items.filter((item) => item.free).length} free</small></div><ChevronDown size={18} /></button>
              <AnimatePresence initial={false}>{open === index && <motion.div initial={{ height: 0, opacity: 0 }} animate={{ height: 'auto', opacity: 1 }} exit={{ height: 0, opacity: 0 }} className="guide-items">{section.items.map((item) => { const locked = !item.free && plan === 'free'; return <button className={locked ? 'locked' : ''} key={item.title} onClick={() => (locked ? onUpgrade() : setReading(item))}><span className="guide-play"><BookOpen size={15} /></span><div><strong>{item.title}</strong><p>{item.description}</p><small>{item.minutes} min read · {locked ? (BILLING_LIVE ? 'Builder' : 'Builder · opening soon') : 'Available'}</small></div><ArrowRight size={15} /></button>; })}</motion.div>}</AnimatePresence>
            </article>
          ))}
        </div>
      </section>
      <AnimatePresence>{reading && <GuideReader item={reading} onClose={() => setReading(null)} />}</AnimatePresence>
    </div>
  );
}

function GuideReader({ item, onClose }: { item: GuideItem; onClose: () => void }) {
  const [blocks, setBlocks] = useState<GuideBlock[] | null>(null);
  useEffect(() => {
    let alive = true;
    loadGuideContent()
      .then((content) => { if (alive) setBlocks(content[item.title] ?? []); })
      .catch(() => { if (alive) setBlocks([]); });
    return () => { alive = false; };
  }, [item.title]);
  useDismiss(true, onClose);
  return (
    <motion.div className="guide-reader-backdrop" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} onClick={onClose}>
      <motion.article
        className="guide-reader panel"
        initial={{ opacity: 0, y: 24 }}
        animate={{ opacity: 1, y: 0 }}
        exit={{ opacity: 0, y: 16 }}
        onClick={(event) => event.stopPropagation()}
      >
        <header>
          <div>
            <span className="eyebrow">Playbook · {item.minutes} min</span>
            <h2>{item.title}</h2>
            <p>{item.description}</p>
          </div>
          <button className="icon-button" onClick={onClose} aria-label="Close playbook"><ArrowLeft size={18} /></button>
        </header>
        <div className="guide-reader-body">
          {blocks === null && <ScreenLoading />}
          {blocks !== null && blocks.length === 0 && <p className="guide-empty">This playbook is being written. Check back shortly.</p>}
          {(blocks ?? []).map((block, index) => {
            if (block.kind === 'callout') {
              return (
                <aside className="guide-callout" key={index}>
                  <Zap size={16} />
                  <div>{block.heading && <strong>{block.heading}</strong>}<p>{block.body}</p></div>
                </aside>
              );
            }
            if (block.kind === 'steps' || block.kind === 'list') {
              return (
                <section key={index}>
                  {block.heading && <h3>{block.heading}</h3>}
                  {block.kind === 'steps' ? (
                    <ol className="guide-steps">{block.items?.map((entry) => <li key={entry}>{entry}</li>)}</ol>
                  ) : (
                    <ul className="guide-list">{block.items?.map((entry) => <li key={entry}><Check size={13} /> <span>{entry}</span></li>)}</ul>
                  )}
                </section>
              );
            }
            return (
              <section key={index}>
                {block.heading && <h3>{block.heading}</h3>}
                <p>{block.body}</p>
              </section>
            );
          })}
        </div>
      </motion.article>
    </motion.div>
  );
}

function HistoryScreen({ history, notify }: { history: PromptHistoryItem[]; notify: (message: string) => void }) {
  const [filter, setFilter] = useState<'all' | 'generated' | 'enhanced'>('all');
  const items = history.filter((item) => filter === 'all' || item.kind === filter);
  return (
    <div className="screen-stack">
      <section className="screen-heading"><div><span className="eyebrow">Intelligence history</span><h1>Your work should compound.</h1><p>Reuse, adapt and learn from the prompts that moved the business.</p></div><div className="filter-buttons">{(['all', 'generated', 'enhanced'] as const).map((value) => <button className={filter === value ? 'active' : ''} onClick={() => setFilter(value)} key={value}>{value}</button>)}</div></section>
      {items.length ? <div className="history-grid">{items.map((item) => { const prompt = String(item.output.prompt ?? item.output.enhanced_prompt ?? ''); return <article className="panel history-card" key={item.id}><div><span>{item.kind === 'generated' ? <WandSparkles size={15} /> : <BrainCircuit size={15} />}{item.kind}</span><small>{new Date(item.created_at).toLocaleString('en-NG', { day: 'numeric', month: 'short', year: 'numeric' })}</small></div><h3>{item.title}</h3><p>{prompt.slice(0, 190)}{prompt.length > 190 ? '…' : ''}</p><button onClick={() => { void navigator.clipboard.writeText(prompt); notify('Copied from history.'); }}><Copy size={14} /> Copy prompt</button></article>; })}</div> : <div className="empty-state large panel"><History size={34} /><strong>No saved intelligence yet.</strong><p>Your authenticated generations will be saved here automatically.</p></div>}
    </div>
  );
}

function Account({
  profile,
  user,
  onDeleted,
  onBuySlot,
  buyingSlot,
  onSwitched,
  dataSaver,
  onDataSaver,
  onProfile,
  onUpgrade,
  notify,
}: {
  profile: UserProfile;
  user: User | null;
  onDeleted: () => void;
  onBuySlot: () => void;
  buyingSlot: boolean;
  onSwitched: () => void;
  dataSaver: boolean;
  onDataSaver: (value: boolean) => void;
  onProfile: (profile: UserProfile) => void;
  onUpgrade: () => void;
  notify: (message: string) => void;
}) {
  const [name, setName] = useState(profile.display_name ?? '');
  const [business, setBusiness] = useState(profile.business_description ?? '');
  const [customer, setCustomer] = useState(profile.target_customer ?? '');
  const [saving, setSaving] = useState(false);
  const [editing, setEditing] = useState(false);
  const [confirmLeave, setConfirmLeave] = useState(false);
  const [refund, setRefund] = useState<RefundStatus | null>(null);
  const [refundReason, setRefundReason] = useState('');
  const [refundOpen, setRefundOpen] = useState(false);
  const [deleteText, setDeleteText] = useState('');
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [dataBusy, setDataBusy] = useState<'export' | 'delete' | 'refund' | null>(null);

  useEffect(() => {
    if (!user) return;
    let cancelled = false;
    api.account()
      .then(({ refund: status }) => { if (!cancelled) setRefund(status); })
      .catch(() => { /* the panel simply stays hidden */ });
    return () => { cancelled = true; };
  }, [user, profile.plan_expires_at]);

  async function downloadData() {
    setDataBusy('export');
    try {
      const blob = await api.exportData();
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = `nurj-data-${new Date().toISOString().slice(0, 10)}.json`;
      link.click();
      URL.revokeObjectURL(url);
    } catch (error) {
      notify(error instanceof Error ? error.message : 'Your data could not be exported.');
    } finally {
      setDataBusy(null);
    }
  }

  async function deleteAccount() {
    if (deleteText !== 'DELETE') return;
    setDataBusy('delete');
    try {
      await api.deleteAccount();
      localStorage.removeItem('nurj-profile-v2');
      localStorage.removeItem('nurj-snippets-v1');
      notify('Your account and data have been deleted.');
      onDeleted();
    } catch (error) {
      notify(error instanceof Error ? error.message : 'Your account could not be deleted.');
      setDataBusy(null);
    }
  }

  async function requestRefund() {
    setDataBusy('refund');
    try {
      const result = await api.requestRefund(refundReason.trim());
      notify(result.message);
      setRefundOpen(false);
      setRefund({ eligible: false, reason: result.message });
      // The server already adjusted the plan; refresh to show what is left.
      window.dispatchEvent(new Event('focus'));
    } catch (error) {
      notify(error instanceof Error ? error.message : 'Your refund could not be requested.');
    } finally {
      setDataBusy(null);
    }
  }

  const dirty =
    name.trim() !== (profile.display_name ?? '').trim() ||
    business.trim() !== (profile.business_description ?? '').trim() ||
    customer.trim() !== (profile.target_customer ?? '').trim();

  // "Save" writes to the profile. "Done editing" only leaves edit mode and
  // never writes: with unsaved changes it asks first, so nothing is saved or
  // thrown away by accident.
  async function save(event?: FormEvent): Promise<boolean> {
    event?.preventDefault();
    if (!dirty) return true;
    const next = { ...profile, display_name: name.trim(), business_description: business.trim(), target_customer: customer.trim(), business_category: classifyBusiness(business) };
    setSaving(true);
    if (user && supabase) {
      const { error } = await supabase.from('profiles').update({ display_name: next.display_name, business_description: next.business_description, target_customer: next.target_customer, business_category: next.business_category, updated_at: new Date().toISOString() }).eq('id', user.id);
      if (error) { notify(error.message); setSaving(false); return false; }
    }
    onProfile(next);
    notify('Workspace profile saved.');
    setSaving(false);
    return true;
  }

  function doneEditing() {
    if (dirty) {
      setConfirmLeave(true);
      return;
    }
    setEditing(false);
  }

  function discardChanges() {
    setName(profile.display_name ?? '');
    setBusiness(profile.business_description ?? '');
    setCustomer(profile.target_customer ?? '');
    setConfirmLeave(false);
    setEditing(false);
  }

  async function saveAndFinish() {
    if (await save()) {
      setConfirmLeave(false);
      setEditing(false);
    }
  }

  return (
    <div className="screen-stack account-screen">
      <section className="screen-heading"><div><span className="eyebrow">Workspace settings</span><h1>Keep Nurj close to the business.</h1><p>Your saved context makes every future prompt faster and more specific.</p></div></section>
      <section className="account-grid">
        <form className="panel account-form" onSubmit={save}>
          <div className="panel-title"><div><span className="eyebrow">Business profile</span><h3>Core context</h3></div><Settings2 size={18} /></div>
          {editing ? (
            <>
              <label><span>Your name</span><input className="field" value={name} maxLength={80} onChange={(event) => setName(event.target.value)} /></label>
              <label><span>Business description</span><textarea className="field" value={business} maxLength={800} onChange={(event) => setBusiness(event.target.value)} placeholder="What you sell and the outcome it creates" /></label>
              <label><span>Target audience</span><textarea className="field" value={customer} maxLength={800} onChange={(event) => setCustomer(event.target.value)} placeholder="The specific people or companies you serve" /></label>
              {confirmLeave ? (
                <div className="account-confirm" role="alert">
                  <strong>You have unsaved changes.</strong>
                  <div>
                    <button type="button" className="button button-primary button-small" disabled={saving} onClick={() => void saveAndFinish()}>Save and finish</button>
                    <button type="button" className="button button-ghost button-small" onClick={discardChanges}>Discard changes</button>
                    <button type="button" className="button button-ghost button-small" onClick={() => setConfirmLeave(false)}>Keep editing</button>
                  </div>
                </div>
              ) : (
                <div className="account-actions">
                  <button className="button button-primary" disabled={saving || !dirty}>{saving ? 'Saving…' : 'Save'}</button>
                  <button type="button" className="button button-ghost" onClick={doneEditing}>Done editing</button>
                </div>
              )}
            </>
          ) : (
            <>
              <div className="account-readonly"><span>Your name</span><p>{profile.display_name || 'Not set'}</p></div>
              <div className="account-readonly"><span>Business description</span><p>{profile.business_description || 'Not set yet'}</p></div>
              <div className="account-readonly"><span>Target audience</span><p>{profile.target_customer || 'Not set yet'}</p></div>
              <div className="account-actions"><button type="button" className="button button-secondary" onClick={() => setEditing(true)}>Edit details</button></div>
            </>
          )}
        </form>
        <div className="account-side">
          <article className="panel plan-card"><span className="eyebrow">Current plan</span><div><h3>{profile.plan === 'free' ? 'Free' : profile.plan === 'builder' ? 'Builder' : 'Operator'}</h3><span className="plan-live"><i /> active</span></div><p>{profile.plan === 'free' ? 'Five prompts and three enhancements each day.' : `Access active${profile.plan_expires_at ? ` until ${new Date(profile.plan_expires_at).toLocaleDateString('en-NG')}` : ''}.`}</p><RoiLine userId={user?.id ?? null} plan={profile.plan === 'free' ? 'builder' : profile.plan} />{(BILLING_LIVE || profile.plan !== 'free') && <button className="button button-secondary" onClick={onUpgrade}>{profile.plan === 'free' ? 'Explore plans' : 'Manage access'}</button>}</article>
          <Businesses profile={profile} userId={user?.id ?? null} notify={notify} onSwitched={onSwitched} onBuySlot={onBuySlot} buying={buyingSlot} />
          <article className="panel data-card">
            <span className="eyebrow">Preferences</span>
            {user && (
              <label className="consent-check">
                <input type="checkbox" checked={!profile.digest_opt_out} onChange={async (event) => {
                  const optOut = !event.target.checked;
                  onProfile({ ...profile, digest_opt_out: optOut });
                  if (supabase) {
                    const { error } = await supabase.from('profiles').update({ digest_opt_out: optOut }).eq('id', user.id);
                    if (error) notify('Your email preference could not be saved.');
                  }
                }} />
                <span>Send me the Monday momentum email: last week's wins and this week's one move.</span>
              </label>
            )}
            {user && profile.plan !== 'free' && (
              <label className="consent-check">
                <input type="checkbox" checked={profile.auto_renew !== false} onChange={async (event) => {
                  const on = event.target.checked;
                  onProfile({ ...profile, auto_renew: on });
                  if (supabase) {
                    const { error } = await supabase.from('profiles').update({ auto_renew: on }).eq('id', user.id);
                    notify(error ? 'Your renewal setting could not be saved.' : on ? 'Auto-renew is on.' : 'Auto-renew is off. Your access runs to the end of this period.');
                  }
                }} />
                <span>Renew my plan automatically every 30 days, charged to the card I paid with. We email you 3 days before.</span>
              </label>
            )}
            <label className="consent-check">
              <input type="checkbox" checked={dataSaver} onChange={(event) => onDataSaver(event.target.checked)} />
              <span>Data saver: turn off animations and background effects on this device.</span>
            </label>
          </article>
          {refund?.eligible && (
            <article className="panel data-card">
              <span className="eyebrow">7-day guarantee</span>
              <h3>Not working for you?</h3>
              <p>You can get a full refund of ₦{(refund.amount / 100).toLocaleString('en-NG')} until {new Date(refund.deadline).toLocaleDateString('en-NG', { day: 'numeric', month: 'long' })}. Once per account. <a href="/refunds" target="_blank" rel="noopener">Refund policy</a></p>
              {refundOpen ? (
                <>
                  <textarea className="field" value={refundReason} maxLength={500} onChange={(event) => setRefundReason(event.target.value)} placeholder="Optional: what didn't work? It helps us improve." />
                  <div className="account-actions">
                    <button className="button button-primary button-small" disabled={dataBusy === 'refund'} onClick={() => void requestRefund()}>{dataBusy === 'refund' ? 'Requesting…' : 'Confirm refund'}</button>
                    <button className="button button-ghost button-small" onClick={() => setRefundOpen(false)}>Cancel</button>
                  </div>
                </>
              ) : (
                <button className="button button-secondary button-small" onClick={() => setRefundOpen(true)}>Request refund</button>
              )}
            </article>
          )}
          {user && (
            <article className="panel data-card">
              <span className="eyebrow">Your data</span>
              <h3>Download or delete</h3>
              <p>Get a copy of everything Nurj holds about you, or delete your account and data for good. Payment records are kept without your name for tax.</p>
              <div className="account-actions">
                <button className="button button-secondary button-small" disabled={dataBusy === 'export'} onClick={() => void downloadData()}>{dataBusy === 'export' ? 'Preparing…' : 'Download my data'}</button>
                {!deleteOpen && <button className="button button-ghost button-small" onClick={() => setDeleteOpen(true)}>Delete account</button>}
              </div>
              {deleteOpen && (
                <div className="account-confirm" role="alert">
                  <strong>This permanently deletes your account, prompts, history and saved items. It cannot be undone. Any paid time left is lost.</strong>
                  <label><span>Type DELETE to confirm</span><input className="field" value={deleteText} autoComplete="off" onChange={(event) => setDeleteText(event.target.value)} /></label>
                  <div>
                    <button className="button button-primary button-small" disabled={deleteText !== 'DELETE' || dataBusy === 'delete'} onClick={() => void deleteAccount()}>{dataBusy === 'delete' ? 'Deleting…' : 'Delete everything'}</button>
                    <button className="button button-ghost button-small" onClick={() => { setDeleteOpen(false); setDeleteText(''); }}>Cancel</button>
                  </div>
                </div>
              )}
            </article>
          )}
          <article className="panel security-card"><ShieldCheck size={21} /><div><strong>Secure by design</strong><p>Secret AI and payment keys remain inside Vercel Functions. Paid-plan fields cannot be edited from the browser.</p></div></article>
          <article className="panel account-identity"><div className="account-avatar">{(name || 'N')[0].toUpperCase()}</div><div><strong>{name || 'Nurj builder'}</strong><span>{user?.email ?? 'Guest workspace'}</span></div><BadgeCheck size={18} /></article>
        </div>
      </section>
      <LegalLinks />
    </div>
  );
}

function Upgrade({
  currentPlan,
  busy,
  userId,
  onBack,
  onChoose,
}: {
  currentPlan: PlanKey;
  busy: PlanKey | null;
  userId: string | null;
  onBack: () => void;
  onChoose: (plan: 'builder' | 'operator') => void;
}) {
  return (
    <main className="focus-shell upgrade-shell">
      <div className="focus-top"><Brand /><button className="button button-ghost button-small" onClick={onBack}><ArrowLeft size={15} /> Back</button></div>
      <section className="upgrade-heading"><span className="eyebrow">Nurj access</span><h1>More movement. Less friction.</h1><p>{BILLING_LIVE ? 'Choose the level that matches how often Nurj needs to work alongside the business.' : 'Paid plans open soon. Until then, keep building on Free; your daily limits reset every morning.'}</p></section>
      <section className="pricing-grid">
        <PlanCard name="Free" price="₦0" description="Test the operating system and build a daily execution habit." features={['5 prompt architectures daily', '3 prompt enhancements daily', 'Free stage playbooks', 'Local guest exploration']} active={currentPlan === 'free'} />
        <PlanCard name="Builder" price="₦10,000" suffix="30 days" description="For a founder actively building pipeline, offers and content." features={['Unlimited prompt architectures and enhancements*', '10 prompt runs a day', '200 saved prompts', '1 business (add more for ₦5,000 each)']} featured active={currentPlan === 'builder'} busy={busy === 'builder'} onChoose={BILLING_LIVE ? () => onChoose('builder') : undefined} />
        <PlanCard name="Operator" price="₦25,000" suffix="30 days" description="For founders running more than one hustle, or running Nurj all day." features={['Everything in Builder', 'Unlimited prompt runs*', 'A monthly prompt pack for your sector', 'Unlimited saved prompts', 'Up to 3 businesses (add 2 more for ₦5,000 each)']} active={currentPlan === 'operator'} busy={busy === 'operator'} onChoose={BILLING_LIVE ? () => onChoose('operator') : undefined} />
      </section>
      <RoiLine userId={userId} plan="builder" />
      {TRANSFER_LIVE && <p className="pricing-note"><ShieldCheck size={14} /> Pay by bank transfer for now; card payments are launching soon. Your plan switches on as soon as the transfer arrives, usually within 30 minutes during the day. 7-day money-back guarantee. *Paid plans have a fair-use ceiling of 150 AI actions a day.</p>}
      {CARD_LIVE && <p className="pricing-note"><ShieldCheck size={14} /> Payments are verified server-side through Paystack. Card payments renew automatically every 30 days; turn this off any time in Account settings and we email you 3 days before each renewal. 7-day money-back guarantee. *Paid plans have a fair-use ceiling of 150 AI actions a day.</p>}
    </main>
  );
}

function PlanCard({
  name,
  price,
  suffix,
  description,
  features,
  featured,
  active,
  busy,
  onChoose,
}: {
  name: string;
  price: string;
  suffix?: string;
  description: string;
  features: string[];
  featured?: boolean;
  active: boolean;
  busy?: boolean;
  onChoose?: () => void;
}) {
  return <article className={`pricing-card ${featured ? 'featured' : ''}`}>{featured && <span className="popular-badge">Most useful</span>}<div><span>{name}</span>{active && <small>Current</small>}</div><h2>{price}</h2>{suffix && <b>/ {suffix}</b>}<p>{description}</p><ul>{features.map((feature) => <li key={feature}><Check size={14} /> {feature}</li>)}</ul>{onChoose && <button className={`button ${featured ? 'button-primary' : 'button-secondary'}`} disabled={busy || active} onClick={onChoose}>{active ? 'Current plan' : busy ? 'Opening Paystack…' : `Choose ${name}`}<ArrowRight size={15} /></button>}</article>;
}

function UsagePill({ used, limit, label }: { used: number; limit: number | null; label: string }) {
  return <div className="usage-pill"><span>{used}/{limit ?? '∞'}</span><div><strong>{label}</strong><small>{limit === null ? 'Unlimited access' : `${Math.max(0, limit - used)} remaining`}</small></div></div>;
}

function CopyButton({ text, notify, primary = false, noun = 'prompt' }: { text: string; notify: (message: string) => void; primary?: boolean; noun?: 'prompt' | 'result' }) {
  async function copy() {
    try {
      await navigator.clipboard.writeText(text);
      notify(noun === 'prompt' ? 'Prompt copied.' : 'Result copied.');
    } catch {
      notify('Could not copy. Select the text and copy it yourself.');
    }
  }
  return <button className={primary ? 'button button-primary' : 'copy-button'} onClick={() => void copy()}><Copy size={14} /> Copy {noun}</button>;
}

function IntelligenceLoader() {
  return <div className="intelligence-loader"><div className="loader-orbit"><Sparkles size={20} /></div><strong>Nurj is structuring the intelligence.</strong><p>Role · Context · Format · Constraint · Next action</p><div className="loader-lines"><i /><i /><i /><i /></div></div>;
}

function RunPanel({
  prompt,
  brief,
  historyId,
  userId,
  businessId,
  ask,
  notify,
  onUsage,
}: {
  prompt: string;
  brief: string;
  historyId: string | null;
  userId: string | null;
  businessId?: string | null;
  ask: (label: string, action: () => void) => void;
  notify: (message: string) => void;
  onUsage: (remaining: number | null) => void;
}) {
  const [activePrompt, setActivePrompt] = useState(prompt);
  const [output, setOutput] = useState<string | null>(null);
  const [runId, setRunId] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [answered, setAnswered] = useState<'yes' | 'no' | null>(null);
  const [complaint, setComplaint] = useState('');
  const [fixing, setFixing] = useState(false);
  const [fixed, setFixed] = useState<EnhanceResult | null>(null);

  useEffect(() => { setActivePrompt(prompt); setOutput(null); setFixed(null); setAnswered(null); }, [prompt]);

  function run(text = activePrompt) {
    ask('Run this prompt', async () => {
      setBusy(true);
      try {
        const result = await api.execute(text, historyId, brief);
        setOutput(result.output);
        setRunId(result.run_id);
        setAnswered(null);
        setFixed(null);
        setComplaint('');
        onUsage(result.remaining);
      } catch (error) {
        notify(error instanceof Error ? error.message : 'Nurj could not run this prompt.');
      } finally {
        setBusy(false);
      }
    });
  }

  async function answer(worked: boolean) {
    setAnswered(worked ? 'yes' : 'no');
    try {
      await api.recordOutcome({ runId, historyId, worked });
      if (worked) notify('Noted. Log the win on your Command page when the money lands.');
    } catch {
      // Never block the user on feedback bookkeeping.
    }
  }

  // Roadmap feature 9: "It didn't work, fix it".
  function fix() {
    if (!complaint.trim()) return;
    ask('Fix this prompt', async () => {
      setFixing(true);
      try {
        const result = await api.refine({ prompt: activePrompt, output: output ?? '', complaint: complaint.trim(), brief });
        setFixed(result);
        onUsage(result.remaining);
      } catch (error) {
        notify(error instanceof Error ? error.message : 'Nurj could not fix this prompt.');
      } finally {
        setFixing(false);
      }
    });
  }

  if (!output) {
    return (
      <div className="run-panel">
        <div>
          <strong>Run it here instead of pasting it elsewhere.</strong>
          <p>Nurj executes the prompt and keeps the result with your history.</p>
        </div>
        <button className="button button-secondary button-small" disabled={busy} onClick={() => run()}>
          {busy ? 'Running…' : 'Run this prompt'} <Rocket size={15} />
        </button>
      </div>
    );
  }

  return (
    <div className="run-output">
      <div className="output-toolbar"><span><Rocket size={14} /> Result</span><CopyButton text={toPlainText(output)} notify={notify} noun="result" /></div>
      <RichText text={output} />
      <ChannelPanel text={output} brief={brief} title="Nurj result" authenticated={Boolean(userId)} ask={ask} onRemaining={onUsage} notify={notify} />
      {answered === null && (
        <div className="outcome-ask">
          <span>Did this actually work?</span>
          <button className="button button-small button-secondary" onClick={() => void answer(true)}>Yes, I used it</button>
          <button className="button button-small button-ghost" onClick={() => void answer(false)}>It didn't work</button>
        </div>
      )}
      {answered === 'yes' && <div className="outcome-ask done"><Check size={14} /> Thanks — this is what makes the next prompt sharper.</div>}
      {answered === 'no' && !fixed && (
        <div className="fix-panel">
          <label><span>What went wrong? One line is enough.</span>
            <textarea className="field" value={complaint} maxLength={500} onChange={(event) => setComplaint(event.target.value)} placeholder="Too generic, wrong tone, too long, wrong audience…" />
          </label>
          <button className="button button-primary button-small" disabled={!complaint.trim() || fixing} onClick={fix}>{fixing ? 'Fixing…' : 'Fix it'} <Sparkles size={14} /></button>
        </div>
      )}
      {fixed && (
        <div className="fix-result">
          <div className="output-toolbar"><span><Sparkles size={14} /> Fixed prompt</span><CopyButton text={fixed.enhanced_prompt} notify={notify} /></div>
          <p className="fix-diagnosis">{fixed.diagnosis}</p>
          <pre>{fixed.enhanced_prompt}</pre>
          <div className="change-list">{fixed.changes.map((change) => <span key={change}><Check size={13} /> {change}</span>)}</div>
          <div className="canvas-footer">
            <SaveToLibrary prompt={fixed.enhanced_prompt} defaultTitle={fixed.title} source="refined" userId={userId} businessId={businessId} notify={notify} />
            <button className="button button-secondary button-small" disabled={busy} onClick={() => { setActivePrompt(fixed.enhanced_prompt); run(fixed.enhanced_prompt); }}>Run the fixed prompt <Rocket size={14} /></button>
          </div>
        </div>
      )}
    </div>
  );
}

function UpgradeWall({
  title,
  body,
  actionLabel,
  onAction,
  onDismiss,
}: {
  title: string;
  body: string;
  actionLabel: string;
  onAction: () => void;
  onDismiss: () => void;
}) {
  return (
    <motion.div className="upgrade-wall" initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }}>
      <div className="upgrade-wall-icon"><Zap size={18} /></div>
      <div>
        <strong>{title}</strong>
        <p>{body}</p>
      </div>
      <div className="upgrade-wall-actions">
        {BILLING_LIVE && <button className="button button-primary button-small" onClick={onAction}>{actionLabel} <ArrowRight size={14} /></button>}
        <button className="button button-ghost button-small" onClick={onDismiss}>{BILLING_LIVE ? 'Not now' : 'OK'}</button>
      </div>
    </motion.div>
  );
}

function PaymentBanner({
  state,
  onRetry,
  onDismiss,
}: {
  state: 'verifying' | 'failed';
  onRetry: () => void;
  onDismiss: () => void;
}) {
  return (
    <div className={`payment-banner ${state}`}>
      {state === 'verifying' ? (
        <><ShieldCheck size={16} /><span>Confirming your payment with Paystack — this can take a moment.</span></>
      ) : (
        <>
          <ShieldCheck size={16} />
          <span>We could not confirm your payment yet. If money left your account it is safe — Paystack settlement can lag by a few minutes.</span>
          <button className="button button-small button-secondary" onClick={onRetry}>Check again</button>
          <button className="button button-small button-ghost" onClick={onDismiss}>Dismiss</button>
        </>
      )}
    </div>
  );
}

function PlanExpiryNotice({
  plan,
  expiresAt,
  onUpgrade,
}: {
  plan: PlanKey;
  expiresAt: string | null;
  onUpgrade: () => void;
}) {
  if (plan === 'free' || !expiresAt) return null;
  const daysLeft = Math.ceil((new Date(expiresAt).getTime() - Date.now()) / 86_400_000);
  if (daysLeft > 5) return null;
  return (
    <div className="expiry-notice">
      <CalendarRange size={16} />
      <span>
        {daysLeft <= 0
          ? 'Your access has ended. Renew to remove the daily limits again.'
          : `Your ${plan === 'builder' ? 'Builder' : 'Operator'} access ends in ${daysLeft} day${daysLeft === 1 ? '' : 's'}.`}
      </span>
      <button className="button button-small button-secondary" onClick={onUpgrade}>Renew now</button>
    </div>
  );
}

function ShareButton({ text, title }: { text: string; title: string }) {
  function share() {
    const message = `${title}\n\n${toPlainText(text)}\n\nBuilt with Nurj`;
    window.open(`https://wa.me/?text=${encodeURIComponent(message)}`, '_blank', 'noopener,noreferrer');
  }
  return (
    <button className="copy-button" onClick={share}>
      <MessageSquare size={14} /> Send to WhatsApp
    </button>
  );
}

function Toast({ message }: { message: string }) {
  return <motion.div className="toast" initial={{ opacity: 0, y: 18, scale: 0.96 }} animate={{ opacity: 1, y: 0, scale: 1 }} exit={{ opacity: 0, y: 10 }}><Check size={15} /> {message}</motion.div>;
}

function LoadingScreen() {
  return <main className="loading-screen"><Ambient /><Brand /><div className="loader-orbit"><Sparkles size={20} /></div><p>Loading your business intelligence…</p></main>;
}

export default App;

function LibraryScreen({ profile, usage, userId, notify, onUpgrade, onUsage }: {
  profile: UserProfile;
  usage: UsageStatus;
  userId: string | null;
  notify: (message: string) => void;
  onUpgrade: () => void;
  onUsage: (remaining: number | null) => void;
}) {
  const { ask, modal } = useUsageConfirm(usage, profile.plan, notify);
  return (
    <>
      {modal}
      <Library profile={profile} userId={userId} notify={notify} onUpgrade={onUpgrade}
        // Saved prompts keep no separate context, so the prompt itself carries the user's constraints.
        renderRun={(prompt) => <RunPanel prompt={prompt} brief="" historyId={null} userId={userId} businessId={profile.active_business_id} ask={ask} notify={notify} onUsage={onUsage} />} />
    </>
  );
}

function ToolsScreen({ profile, usage, authenticated, notify, onUsage }: {
  profile: UserProfile;
  usage: UsageStatus;
  authenticated: boolean;
  notify: (message: string) => void;
  onUsage: (remaining: number | null) => void;
}) {
  const { ask, modal } = useUsageConfirm(usage, profile.plan, notify);
  return (
    <>
      {modal}
      <Suspense fallback={<ScreenLoading />}>
        <Calculators ask={ask} authenticated={authenticated} notify={notify} onRemaining={onUsage} />
      </Suspense>
    </>
  );
}
