import { useCallback, useEffect, useState } from "react";
import Hero from "./components/Hero";
import SubpageHeader from "./components/SubpageHeader";
import AboutSection from "./components/AboutSection";
import AssessmentSection from "./components/AssessmentSection";
import BiomarkersSection from "./components/BiomarkersSection";
import BenchmarksSection from "./components/BenchmarksSection";
import { FaqSection, Footer } from "./components/FaqAndFooter";

function normalizeRoute(pathname) {
  if (pathname === "/assess" || pathname === "/assess/") return "/assess";
  if (pathname === "/benchmarks" || pathname === "/benchmarks/") return "/benchmarks";
  return "/";
}

export default function App() {
  const [route, setRoute] = useState(() => normalizeRoute(window.location.pathname));
  const [progress, setProgress] = useState(0);
  const [loaderGone, setLoaderGone] = useState(() => normalizeRoute(window.location.pathname) !== "/");
  const [loaderFading, setLoaderFading] = useState(false);
  const [sceneError, setSceneError] = useState(false);
  const [contextToast, setContextToast] = useState(false);
  const [health, setHealth] = useState(null);
  const [meta, setMeta] = useState(null);
  const [benchmarks, setBenchmarks] = useState(null);

  useEffect(() => {
    const onPop = () => {
      const next = normalizeRoute(window.location.pathname);
      setRoute(next);
      if (next !== "/") {
        setLoaderGone(true);
        document.body.classList.add("is-scene-ready");
      }
      window.scrollTo({ top: 0, behavior: "instant" });
    };
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, []);

  useEffect(() => {
    fetch("/api/health")
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => data && setHealth(data))
      .catch(() => {});

    fetch("/api/meta")
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => data && setMeta(data))
      .catch(() => {});

    fetch("/api/benchmarks")
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => data && setBenchmarks(data))
      .catch(() => {});
  }, []);

  const navigate = useCallback((path, hash = null) => {
    const next = normalizeRoute(path);
    const fullUrl = hash ? `${next}#${hash}` : next;
    if (window.location.pathname !== next || (hash && window.location.hash !== `#${hash}`)) {
      window.history.pushState({}, "", fullUrl);
    }
    if (next === "/") {
      // Returning to Home starts fresh without blocking loader if already visited
      setRoute("/");
      if (hash) {
        setTimeout(() => {
          const el = document.getElementById(hash);
          if (el) el.scrollIntoView({ behavior: "smooth" });
        }, 60);
      } else {
        window.scrollTo({ top: 0, behavior: "instant" });
      }
    } else {
      setLoaderGone(true);
      document.body.classList.add("is-scene-ready");
      setRoute(next);
      window.scrollTo({ top: 0, behavior: "instant" });
    }
  }, []);

  const handleReady = useCallback(() => {
    document.body.classList.add("is-scene-ready");
    setLoaderFading(true);
    setTimeout(() => setLoaderGone(true), 600);
  }, []);

  const handleError = useCallback(() => {
    setSceneError(true);
    document.body.classList.add("is-scene-ready");
  }, []);

  const handleContextLost = useCallback(() => {
    setContextToast(true);
    setTimeout(() => setContextToast(false), 3200);
  }, []);

  if (route === "/assess") {
    return (
      <div className="subpage-shell">
        <SubpageHeader route={route} navigate={navigate} health={health} />
        <main>
          <AssessmentSection presets={meta?.presets || []} />
        </main>
        <div className="subpage-footer-wrap">
          <Footer navigate={navigate} />
        </div>
      </div>
    );
  }

  if (route === "/benchmarks") {
    return (
      <div className="subpage-shell">
        <SubpageHeader route={route} navigate={navigate} health={health} />
        <main>
          <BenchmarksSection benchmarks={benchmarks} />
        </main>
        <div className="subpage-footer-wrap">
          <Footer navigate={navigate} />
        </div>
      </div>
    );
  }

  return (
    <>
      <Hero
        health={health}
        navigate={navigate}
        onProgress={setProgress}
        onReady={handleReady}
        onError={handleError}
        onContextLost={handleContextLost}
      />

      <main>
        <AboutSection cohort={meta?.cohort} />
        <BiomarkersSection parameters={meta?.parameters || []} />
        <div className="home-cta-strip">
          <div className="home-cta-inner">
            <div>
              <p className="kicker" style={{ marginBottom: 8 }}>Ready to evaluate a case?</p>
              <h2 className="serif home-cta-title">Open the dedicated clinical workspace.</h2>
            </div>
            <div className="home-cta-actions">
              <button type="button" className="predict-btn cta-btn" onClick={() => navigate("/assess")}>
                Start Risk Assessment
              </button>
              <button type="button" className="btn-outline" onClick={() => navigate("/benchmarks")}>
                View Benchmarks
              </button>
            </div>
          </div>
        </div>
        <FaqSection />
      </main>

      <Footer navigate={navigate} />

      {!loaderGone && (
        <div className={`loader-overlay${loaderFading ? " is-fading" : ""}`}>
          {sceneError ? (
            <p className="loader-error">
              Unable to start the 3D scene. Please reload the page.
            </p>
          ) : (
            <div className="loader-ring-wrap">
              <div className="loader-ring" />
              <span className="loader-pct">{progress}%</span>
            </div>
          )}
        </div>
      )}

      {contextToast && (
        <div className="scene-toast" role="status">
          Graphics context interrupted. Reload the page to restore the 3D scene.
        </div>
      )}
    </>
  );
}
