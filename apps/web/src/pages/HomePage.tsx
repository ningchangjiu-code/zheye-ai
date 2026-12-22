import { useState, useEffect, useCallback, useMemo, useRef, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { useNavigate, Link, useSearchParams } from "react-router-dom";
import {
  ArrowRight, Sparkles, Check, Zap, Book, FileText,
  Mic, Paperclip, Brain, History, Cloud, Download,
  Edit3, User, FolderOpen
} from "../components/icons";
import { useAuth } from "../contexts/AuthContext";
import { usePreloadRoute } from "../hooks/usePreloadRoute";
import { useMediaQuery } from "../hooks/useMediaQuery";
import { authConfig } from "../config/auth";
import { buildUpgradeUrl } from "../config/upgradeExperience";
import { PublicHeader } from "../components/PublicHeader";

// Scene definitions for the product preview carousel
const SCENES = [
  { id: 'create', duration: 5000 },
  { id: 'suggest', duration: 5000 },
  { id: 'edit', duration: 5000 },
] as const;

type SceneId = typeof SCENES[number]['id'];

const HOME_CTA_SOURCES = {
  hero: "home_hero",
  cta: "home_cta",
} as const;

export default function HomePage() {
  const { t } = useTranslation(['home', 'privacy']);
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const { user } = useAuth();
  const prefersReducedMotion = useMediaQuery("(prefers-reduced-motion: reduce)");
  const [activeScene, setActiveScene] = useState(0);
  const [isTransitioning, setIsTransitioning] = useState(false);
  const [sceneProgress, setSceneProgress] = useState(0);
  const [isDemoPaused, setIsDemoPaused] = useState(false);
  const sceneTransitionTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const demoSectionRef = useRef<HTMLDivElement | null>(null);
  const planIntent = useMemo(() => {
    const rawPlan = searchParams.get("plan");
    if (!rawPlan) {
      return undefined;
    }
    const trimmedPlan = rawPlan.trim();
    return trimmedPlan.length > 0 ? trimmedPlan : undefined;
  }, [searchParams]);
  const withPlanIntent = useCallback((path: string): string => {
    if (!planIntent) {
      return path;
    }

    const parsed = new URL(path, "https://zenstory.local");
    if (!parsed.searchParams.has("plan")) {
      parsed.searchParams.set("plan", planIntent);
    }

    return `${parsed.pathname}${parsed.search}${parsed.hash}`;
  }, [planIntent]);
  const withAttributionSource = useCallback((path: string, source?: string): string => {
    const pathWithPlanIntent = withPlanIntent(path);
    return source ? buildUpgradeUrl(pathWithPlanIntent, source) : pathWithPlanIntent;
  }, [withPlanIntent]);

  // 路由预加载 - 在用户鼠标 hover 时预加载 Dashboard
  const preloadDashboard = usePreloadRoute(
    () => import("../pages/Dashboard"),
    "/dashboard"
  );
  const preloadRegister = usePreloadRoute(
    () => import("../pages/Register"),
    "/register"
  );
  const preloadLogin = usePreloadRoute(
    () => import("../pages/Login"),
    "/login"
  );

  const handleGetStartedWithSource = (source: string) => {
    if (user) {
      navigate("/dashboard");
    } else if (authConfig.registrationEnabled) {
      navigate(withAttributionSource("/register", source));
    } else {
      navigate(withAttributionSource("/login", source));
    }
  };
  const handleGetStartedHover = () => {
    // 根据用户状态预加载相应路由
    if (user) {
      preloadDashboard();
    } else if (authConfig.registrationEnabled) {
      preloadRegister();
    } else {
      preloadLogin();
    }
  };

  const handleViewDemo = () => {
    demoSectionRef.current?.focus({ preventScroll: true });
    demoSectionRef.current?.scrollIntoView({
      behavior: prefersReducedMotion ? "auto" : "smooth",
      block: "start",
    });
  };

  // Auto-rotate scenes with progress
  useEffect(() => {
    if (sceneTransitionTimeoutRef.current !== null) {
      clearTimeout(sceneTransitionTimeoutRef.current);
      sceneTransitionTimeoutRef.current = null;
    }
    if (prefersReducedMotion || isDemoPaused) {
      setSceneProgress(0);
      setIsTransitioning(false);
      return;
    }

    setSceneProgress(0);
    const duration = SCENES[activeScene].duration;
    const startTime = Date.now();

    const timer = setInterval(() => {
      const elapsed = Date.now() - startTime;
      const progress = Math.min(100, (elapsed / duration) * 100);
      setSceneProgress(progress);

      if (elapsed >= duration) {
        clearInterval(timer);
        // A manual choice made near this deadline owns the pending transition.
        if (sceneTransitionTimeoutRef.current !== null) return;
        setIsTransitioning(true);
        sceneTransitionTimeoutRef.current = setTimeout(() => {
          sceneTransitionTimeoutRef.current = null;
          setActiveScene((prev) => (prev + 1) % SCENES.length);
          setIsTransitioning(false);
          setSceneProgress(0);
        }, 300);
      }
    }, 80);

    return () => {
      clearInterval(timer);
      if (sceneTransitionTimeoutRef.current !== null) {
        clearTimeout(sceneTransitionTimeoutRef.current);
        sceneTransitionTimeoutRef.current = null;
      }
    };
  }, [activeScene, prefersReducedMotion, isDemoPaused]);

  // Handle manual scene selection
  const handleSceneSelect = useCallback((index: number) => {
    if (index === activeScene) return;

    if (sceneTransitionTimeoutRef.current !== null) {
      clearTimeout(sceneTransitionTimeoutRef.current);
      sceneTransitionTimeoutRef.current = null;
    }

    if (prefersReducedMotion) {
      setActiveScene(index);
      setSceneProgress(0);
      return;
    }

    setIsTransitioning(true);
    sceneTransitionTimeoutRef.current = setTimeout(() => {
      sceneTransitionTimeoutRef.current = null;
      setActiveScene(index);
      setIsTransitioning(false);
      setSceneProgress(0);
    }, 300);
  }, [activeScene, prefersReducedMotion]);

  // Render scene content based on active scene
  const renderSceneContent = (sceneId: SceneId) => {
    switch (sceneId) {
      case 'create':
        return <SceneCreate />;
      case 'suggest':
        return <SceneSuggest />;
      case 'edit':
        return <SceneEdit />;
    }
  };

  return (
    <div className="home-page public-page min-h-screen relative overflow-x-clip bg-[hsl(var(--bg-primary))]">

      {/* Header */}
      <PublicHeader maxWidth="max-w-6xl" />

      <main>
      {/* Hero Section */}
      <section className="pt-16 md:pt-24 lg:pt-28 pb-10 md:pb-14 lg:pb-16 px-4 md:px-6 relative">
        <div className="max-w-6xl mx-auto">
          <div className="grid lg:grid-cols-2 gap-8 md:gap-12 lg:gap-16 items-center">
            {/* Left - Content */}
            <div className="space-y-6 md:space-y-8">
              {/* Badge */}
              <div className="inline-flex items-center gap-2 border-b border-[hsl(var(--border-color))] pb-2">
                <Zap className="w-3.5 h-3.5 text-[hsl(var(--accent-primary))]" />
                <span className="text-xs md:text-sm font-medium tracking-wide text-[hsl(var(--text-secondary))]">{t('home:hero.badge')}</span>
              </div>
              
              <div>
                <h1 className="text-[32px] sm:text-4xl md:text-5xl lg:text-[52px] text-balance font-medium leading-[1.15] md:leading-[1.08] text-[hsl(var(--text-primary))] mb-4 md:mb-5">
                  {t('home:hero.titlePart1')}
                  <br />
                  <span className="text-[hsl(var(--text-primary))]">
                    {t('home:hero.titlePart2')}
                  </span>
                </h1>

                <p className="text-base md:text-lg text-[hsl(var(--text-secondary))] leading-relaxed mb-8 md:mb-10">
                  {t('home:hero.description')}
                </p>
              </div>

              {/* CTA Button - 只对未登录用户显示 */}
              {!user && (
                <div>
                  <div className="flex flex-wrap items-center gap-2.5 md:gap-3">
                    <button
                      onClick={() => handleGetStartedWithSource(HOME_CTA_SOURCES.hero)}
                      onMouseEnter={handleGetStartedHover}
                      onFocus={handleGetStartedHover}
                      className="group relative h-11 md:h-12 lg:h-13 px-5 md:px-6 lg:px-7 text-[14px] md:text-[15px] font-medium inline-flex items-center gap-2 md:gap-3 bg-[hsl(var(--accent-primary))] text-white rounded-md transition-colors hover:bg-[hsl(var(--accent-dark))]"
                    >
                      <span className="relative z-10">{t('home:hero.cta')}</span>
                      <ArrowRight className="w-4 h-4 md:w-5 md:h-5 relative z-10 group-hover:translate-x-0.5 transition-transform" />
                    </button>
                    <button
                      onClick={handleViewDemo}
                      className="h-11 md:h-12 lg:h-13 px-5 md:px-6 lg:px-7 text-[14px] md:text-[15px] font-medium inline-flex items-center gap-2 rounded-md border border-[hsl(var(--border-color))] bg-transparent text-[hsl(var(--text-primary))] hover:bg-[hsl(var(--bg-tertiary))] transition-colors"
                    >
                      {t('home:hero.secondaryCta', '查看演示')}
                    </button>
                  </div>
                  <p className="text-[10px] md:text-xs text-[hsl(var(--text-secondary))] mt-2 md:mt-3">
                    {t('home:hero.ctaSubtext')}
                  </p>
                </div>
              )}
              
              {/* Features */}
              <div className="flex flex-wrap gap-x-6 gap-y-2.5 md:gap-x-8 md:gap-y-3 pt-4 md:pt-6">
                <div className="flex items-center gap-2 md:gap-2.5 text-xs md:text-sm text-[hsl(var(--text-secondary))]">
                  <Check className="w-4 h-4 md:w-4.5 md:h-4.5 text-[hsl(var(--success-text))]" strokeWidth={2.5} />
                  <span className="font-medium">{t('home:features.cloudSave')}</span>
                </div>
                <div className="flex items-center gap-2 md:gap-2.5 text-xs md:text-sm text-[hsl(var(--text-secondary))]">
                  <Check className="w-4 h-4 md:w-4.5 md:h-4.5 text-[hsl(var(--success-text))]" strokeWidth={2.5} />
                  <span className="font-medium">{t('home:features.multiDevice')}</span>
                </div>
                <div className="flex items-center gap-2 md:gap-2.5 text-xs md:text-sm text-[hsl(var(--text-secondary))]">
                  <Check className="w-4 h-4 md:w-4.5 md:h-4.5 text-[hsl(var(--success-text))]" strokeWidth={2.5} />
                  <span className="font-medium">{t('home:features.versionHistory')}</span>
                </div>
              </div>
            </div>

            {/* Right - Product Preview with Scene Carousel */}
            <div
              ref={demoSectionRef}
              role="region"
              tabIndex={-1}
              aria-label={t('home:hero.secondaryCta', '查看演示')}
              className="relative scroll-mt-16"
            >
              <div className="relative border border-[hsl(var(--border-color))] bg-[hsl(var(--bg-secondary))] shadow-[0_18px_50px_hsl(25_18%_10%/0.08)] overflow-hidden">
                  <div className="h-11 md:h-12 bg-[hsl(var(--bg-secondary))] border-b border-[hsl(var(--border-color))] flex items-center justify-between px-3 md:px-4 gap-3">
                    <div className="min-w-0 flex items-center gap-2 text-xs md:text-sm font-medium text-[hsl(var(--text-primary))]">
                      <Sparkles className="w-3.5 h-3.5 shrink-0 text-[hsl(var(--accent-primary))]" />
                      <span className="truncate">{t('home:demo.projectName')}</span>
                    </div>
                    <span className="shrink-0 text-[9px] md:text-[10px] font-medium tracking-wide text-[hsl(var(--text-secondary))]">
                      {t('home:demo.badge')}
                    </span>
                  </div>
                  
                  {/* Scene content with transition */}
                  <div data-testid="home-demo-scene" className={prefersReducedMotion ? 'opacity-100' : `transition-opacity duration-[var(--duration-base)] ease-[var(--ease-standard)] ${isTransitioning ? 'opacity-0' : 'opacity-100'}`}>
                    {renderSceneContent(SCENES[activeScene].id)}
                  </div>
              </div>
              
              {/* Scene indicator - text buttons */}
              <div className="flex flex-wrap gap-2 justify-center mt-4 md:mt-5">
                {SCENES.map((scene, index) => (
                  <button
                    key={scene.id}
                    type="button"
                    aria-pressed={index === activeScene}
                    onClick={() => handleSceneSelect(index)}
                    className={`min-h-10 text-xs px-3 md:px-4 border-b-2 transition-colors ${
                      index === activeScene
                        ? 'border-[hsl(var(--accent-primary))] text-white'
                        : 'border-transparent text-[hsl(var(--text-secondary))] hover:text-[hsl(var(--text-primary))]'
                    }`}
                  >
                    {t(`home:demo.scenes.${scene.id}`)}
                  </button>
                ))}
              </div>

              {!prefersReducedMotion && (
                <div data-testid="home-demo-playback-controls" className="mt-3 flex items-center justify-center gap-3">
                  <button
                    type="button"
                    onClick={() => setIsDemoPaused((paused) => !paused)}
                    className="h-11 shrink-0 px-3 text-xs rounded-lg border border-[hsl(var(--border-color))] text-[hsl(var(--text-secondary))] hover:bg-[hsl(var(--bg-tertiary))]"
                  >
                    {isDemoPaused ? t('home:demo.resume') : t('home:demo.pause')}
                  </button>
                  <div
                    role="progressbar"
                    aria-label={t('home:demo.progressLabel')}
                    aria-valuemin={0}
                    aria-valuemax={100}
                    aria-valuenow={Math.round(sceneProgress)}
                    className="w-28 md:w-36 h-1 bg-[hsl(var(--bg-tertiary))] overflow-hidden"
                  >
                    <div
                      className="h-full bg-[hsl(var(--accent-primary))] transition-[width] duration-100"
                      style={{ width: `${sceneProgress}%` }}
                    />
                  </div>
                  <span className="shrink-0 text-[11px] tabular-nums text-[hsl(var(--text-secondary))]">
                    {activeScene + 1} / {SCENES.length}
                  </span>
                </div>
              )}

            </div>
          </div>
        </div>
      </section>

      {/* Features */}
      <section className="py-12 md:py-20 px-4 md:px-6 bg-[hsl(var(--bg-primary))]">
        <div className="max-w-6xl mx-auto">
          <div className="mb-10 md:mb-12 max-w-2xl">
            <h2 className="text-2xl md:text-3xl lg:text-[36px] font-medium text-[hsl(var(--text-primary))] mb-3">{t('home:whyChoose.title')}</h2>
            <p className="text-sm md:text-base text-[hsl(var(--text-secondary))]">{t('home:whyChoose.subtitle')}</p>
          </div>
          
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-x-8 gap-y-10 md:gap-y-12">
            {[
              { icon: Mic, key: 'voiceInput' },
              { icon: Paperclip, key: 'materialUpload' },
              { icon: Brain, key: 'contextAware' },
              { icon: History, key: 'versionHistory' },
              { icon: Cloud, key: 'cloudSync' },
              { icon: Download, key: 'export' }
            ].map((item, i) => {
              const featureTitle = t(`home:whyChoose.${item.key}.title`);
              const featureDesc = t(`home:whyChoose.${item.key}.description`);
              return (
              <div key={i} className="group border-t border-[hsl(var(--border-color))] pt-5 md:pt-6 hover:border-[hsl(var(--accent-primary)/0.65)] transition-colors">
                <div className="flex items-center gap-3 mb-3 md:mb-4">
                  <item.icon className="w-4 h-4 md:w-5 md:h-5 text-[hsl(var(--accent-primary))]" />
                  <h3 className="text-base md:text-lg font-medium text-[hsl(var(--text-primary))]">{featureTitle}</h3>
                </div>
                <p className="text-xs md:text-sm text-[hsl(var(--text-secondary))] leading-relaxed">{featureDesc}</p>
              </div>
            )})}
          </div>
        </div>
      </section>

      {/* CTA Section - 只对未登录用户显示 */}
      {!user && (
        <section className="py-14 md:py-24 lg:py-28 px-4 md:px-6 relative overflow-hidden bg-[hsl(var(--bg-secondary))] border-t border-[hsl(var(--border-color))]">
          <div className="max-w-6xl mx-auto text-center relative z-10 px-4 md:px-6">
            <h2 className="text-3xl md:text-4xl lg:text-[40px] font-medium text-[hsl(var(--text-primary))] mb-4">{t('home:cta.title')}</h2>
            <p className="text-lg md:text-xl text-[hsl(var(--text-secondary))] mb-6 md:mb-8">{t('home:cta.subtitle')}</p>
            <button
              onClick={() => handleGetStartedWithSource(HOME_CTA_SOURCES.cta)}
              onMouseEnter={handleGetStartedHover}
              onFocus={handleGetStartedHover}
              className="group relative h-12 md:h-14 px-6 md:px-8 lg:px-10 text-[15px] md:text-[16px] font-medium inline-flex items-center gap-2 md:gap-2.5 bg-[hsl(var(--accent-primary))] text-white rounded-md transition-colors hover:bg-[hsl(var(--accent-dark))]"
            >
              <span className="relative z-10">{t('home:cta.button')}</span>
              <ArrowRight className="w-4 h-4 md:w-5 md:h-5 relative z-10 group-hover:translate-x-1 transition-transform" />
            </button>
          </div>
        </section>
      )}

      </main>
      {/* Footer */}
      <footer className="py-4 md:py-6 px-4 md:px-6 border-t border-[hsl(var(--border-color))] bg-[hsl(var(--bg-primary))]">
        <div className="max-w-6xl mx-auto text-center space-y-1 md:space-y-2">
          <div className="flex flex-wrap items-center justify-center gap-4 text-xs">
            <Link to="/privacy-policy" className="text-[hsl(var(--text-secondary))] hover:opacity-100 transition-opacity">
              {t('privacy:footer.privacy')}
            </Link>
            <Link to="/terms-of-service" className="text-[hsl(var(--text-secondary))] hover:opacity-100 transition-opacity">
              {t('privacy:footer.terms')}
            </Link>
          </div>
          <p className="text-xs text-[hsl(var(--text-secondary))]">{t('home:footer.copyright', { year: new Date().getFullYear() })}</p>
        </div>
      </footer>
    </div>
  );
}

// ============================================
// Scene Components
// ============================================

type DemoScene = 'create' | 'suggest' | 'edit';

const DEMO_SCENE_TRANSLATION_KEY = {
  create: 'sceneCreate',
  suggest: 'sceneSuggest',
  edit: 'sceneEdit',
} as const;

const DEMO_SCENE_STATUS_KEY = {
  create: 'created',
  suggest: 'writing',
  edit: 'updated',
} as const;

const DEMO_FILES = [
  { key: 'worldBuilding', icon: FolderOpen },
  { key: 'characters', icon: User },
  { key: 'outline', icon: FileText },
  { key: 'currentFile', icon: Book },
] as const;

function DemoFileTree() {
  const { t } = useTranslation(['home']);
  return (
    <aside className="hidden md:block md:w-[21%] min-w-[128px] bg-[hsl(var(--bg-secondary))] border-r border-[hsl(var(--border-color))] p-3 shrink-0">
      <div className="text-[10px] text-[hsl(var(--text-secondary))] uppercase tracking-wider font-semibold mb-2">
        {t('home:preview.projectFiles')}
      </div>
      <div className="space-y-0.5">
        {DEMO_FILES.map(({ key, icon: Icon }) => {
          const selected = key === 'currentFile';
          return (
            <div
              key={key}
              className={`flex items-center gap-2 min-h-8 px-2 rounded-md text-[11px] ${selected
                ? 'bg-[hsl(var(--accent-primary)/0.1)] text-[hsl(var(--accent-primary))] font-medium'
                : 'text-[hsl(var(--text-secondary))]'}`}
            >
              <Icon className="w-3.5 h-3.5 shrink-0" />
              <span className="truncate">{t(`home:preview.${key}`)}</span>
            </div>
          );
        })}
      </div>
    </aside>
  );
}

function DemoAssistant({ scene }: { scene: DemoScene }) {
  const { t } = useTranslation(['home']);
  const isWriting = scene === 'suggest';
  const statusIcon = scene === 'create' ? Check : scene === 'edit' ? History : Edit3;
  const StatusIcon = statusIcon;
  const translationKey = DEMO_SCENE_TRANSLATION_KEY[scene];

  return (
    <section className="w-full md:w-[35%] min-w-[180px] bg-[hsl(var(--bg-secondary))] border-t md:border-t-0 md:border-l border-[hsl(var(--border-color))] flex flex-col shrink-0">
      <div className="h-10 px-3 border-b border-[hsl(var(--border-color))] flex items-center gap-2">
        <Sparkles className="w-3.5 h-3.5 text-[hsl(var(--accent-primary))]" />
        <span className="text-[10px] text-[hsl(var(--text-secondary))] font-semibold uppercase tracking-wider">
          {t('home:preview.assistant')}
        </span>
      </div>
      <div className="flex-1 p-2.5 space-y-2 overflow-hidden">
        <div className="flex justify-end">
          <div className="max-w-[92%] px-3 py-1.5 rounded-xl rounded-br-sm bg-[hsl(var(--accent-primary))] text-[11px] text-white">
            {t(`home:preview.${translationKey}.ai.input`)}
          </div>
        </div>
        <div className="flex justify-start">
          <div className="max-w-[92%] px-3 py-1.5 rounded-xl rounded-bl-sm bg-[hsl(var(--bg-tertiary))] text-[11px] text-[hsl(var(--text-secondary))]">
            {t(`home:preview.${translationKey}.ai.response`)}
          </div>
        </div>
        <div className="rounded-lg bg-[hsl(var(--accent-primary)/0.07)] p-2.5">
          <div className="flex items-center gap-2">
            <StatusIcon className={`w-3.5 h-3.5 text-[hsl(var(--accent-primary))] ${isWriting ? 'animate-pulse motion-reduce:animate-none' : ''}`} />
            <span className="text-[11px] font-semibold text-[hsl(var(--accent-primary))]">
              {t(`home:preview.${translationKey}.ai.${DEMO_SCENE_STATUS_KEY[scene]}`)}
            </span>
          </div>
          <p className="mt-1.5 text-[10px] leading-relaxed text-[hsl(var(--text-secondary))]">
            {t(`home:preview.${translationKey}.ai.desc`)}
          </p>
        </div>
      </div>
      <div className="p-2.5 border-t border-[hsl(var(--border-color))]">
        <div className="h-8 px-3 rounded-lg bg-[hsl(var(--bg-tertiary))] flex items-center justify-between">
          <span className="text-[11px] text-[hsl(var(--text-secondary))]">{t('home:preview.inputPlaceholder')}</span>
          <Mic className="w-3.5 h-3.5 text-[hsl(var(--text-secondary))]" />
        </div>
      </div>
    </section>
  );
}

function DemoWorkspace({ scene, children }: { scene: DemoScene; children: ReactNode }) {
  return (
    <div className="flex flex-col md:flex-row h-auto md:h-[380px]">
      <DemoFileTree />
      <div className="w-full md:w-[44%] min-h-[220px] p-4 bg-[hsl(var(--bg-primary))] overflow-hidden">
        {children}
      </div>
      <DemoAssistant scene={scene} />
    </div>
  );
}

function SceneCreate() {
  const { t } = useTranslation(['home']);
  return (
    <DemoWorkspace scene="create">
      <div className="text-sm font-semibold text-[hsl(var(--text-primary))] mb-3">{t('home:preview.currentFile')}</div>
      <div className="space-y-3 text-xs leading-relaxed text-[hsl(var(--text-secondary))]">
        <p>{t('home:preview.sceneCreate.content1')}</p>
        <p>{t('home:preview.sceneCreate.content2')}</p>
        <div className="rounded-lg bg-[hsl(var(--bg-secondary))] p-3">
          <div className="mb-2 text-[10px] font-semibold text-[hsl(var(--text-secondary))]">{t('home:preview.sceneCreate.contextTitle')}</div>
          <div className="flex flex-wrap gap-1.5">
            {[t('home:preview.outline'), t('home:preview.characters'), t('home:preview.worldBuilding')].map(label => (
              <span key={label} className="rounded-full bg-[hsl(var(--bg-tertiary))] px-2 py-1 text-[10px] text-[hsl(var(--text-primary))]">{label}</span>
            ))}
          </div>
        </div>
      </div>
    </DemoWorkspace>
  );
}

function SceneSuggest() {
  const { t } = useTranslation(['home']);
  return (
    <DemoWorkspace scene="suggest">
      <div className="text-sm font-semibold text-[hsl(var(--text-primary))] mb-3">{t('home:preview.currentFile')}</div>
      <div className="space-y-2 text-xs leading-relaxed text-[hsl(var(--text-secondary))]">
        <p>{t('home:preview.sceneSuggest.content1')}</p>
        <p>{t('home:preview.sceneSuggest.content2')}</p>
        <p className="text-[hsl(var(--text-primary))]">
          {t('home:preview.sceneSuggest.content3')}
          <span className="inline-block w-0.5 h-3.5 bg-[hsl(var(--accent-primary))] ml-1 align-middle animate-pulse motion-reduce:animate-none" />
        </p>
      </div>
    </DemoWorkspace>
  );
}

function SceneEdit() {
  const { t } = useTranslation(['home']);
  return (
    <DemoWorkspace scene="edit">
      <div className="flex items-center justify-between gap-2 mb-3">
        <div className="text-sm font-semibold text-[hsl(var(--text-primary))]">{t('home:preview.currentFile')}</div>
        <span className="text-[10px] text-[hsl(var(--text-secondary))]">{t('home:preview.sceneEdit.version')}</span>
      </div>
      <div className="space-y-2.5 text-xs leading-relaxed">
        <div className="rounded-lg bg-[hsl(var(--bg-secondary))] p-3">
          <div className="mb-1 text-[10px] text-[hsl(var(--text-secondary))]">{t('home:preview.sceneEdit.original')}</div>
          <p className="text-[hsl(var(--text-secondary))]">{t('home:preview.sceneEdit.originalText')}</p>
        </div>
        <div className="rounded-lg bg-[hsl(var(--accent-primary)/0.07)] p-3">
          <div className="mb-1 text-[10px] font-medium text-[hsl(var(--accent-primary))]">{t('home:preview.sceneEdit.suggestion')}</div>
          <p className="text-[hsl(var(--text-primary))]">{t('home:preview.sceneEdit.suggestionText')}</p>
        </div>
      </div>
    </DemoWorkspace>
  );
}
