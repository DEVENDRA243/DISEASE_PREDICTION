import { useMemo, useRef, useState } from "react";
import BloodScene from "./BloodScene";
import { LOGO_PATHS } from "../lib/settings";

export function BrandLogo({ className = "brand-logo" }) {
  return (
    <svg
      className={className}
      viewBox="0 0 40 40"
      xmlns="http://www.w3.org/2000/svg"
      aria-hidden="true"
    >
      {LOGO_PATHS.map((d, i) => (
        <path key={i} d={d} fill="#ffffff" />
      ))}
    </svg>
  );
}

const NAV_ITEMS = [
  { label: "Home", href: "#home", path: "/" },
  { label: "About", href: "#about", path: null },
  { label: "Assess", href: "/assess", path: "/assess" },
  { label: "Benchmarks", href: "/benchmarks", path: "/benchmarks" },
];

export default function Hero({
  health,
  navigate,
  onProgress,
  onReady,
  onError,
  onContextLost,
}) {
  const trackRef = useRef(null);
  const frameRef = useRef(null);
  const [activeHref, setActiveHref] = useState("#home");

  // Deterministic 32-bar animated spectrum matching the exact Sera Lab formula
  const bars = useMemo(() => {
    return Array.from({ length: 32 }, (_, i) => {
      const level = (k) =>
        (0.22 + ((47 * i + 13 * i * i + k * (19 * i + 31)) % 79) / 100).toFixed(3);
      return {
        idx: i,
        peak: i % 6 === 3,
        l0: level(0),
        l1: level(1),
        l2: level(2),
        l3: level(3),
        dur: (4.2 + ((11 * i) % 23) * 0.1).toFixed(1),
        delay: (-0.23 * i).toFixed(2),
      };
    });
  }, []);

  const handleNavClick = (e, href, path = null) => {
    const isModified = e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0;
    if (isModified) return;
    e.preventDefault();

    if (path && path !== "/") {
      navigate?.(path);
      return;
    }

    setActiveHref(href);
    const id = href.slice(1);
    const target = document.getElementById(id);
    const compact =
      window.matchMedia("(max-width: 767px)").matches ||
      (window.matchMedia("(pointer: coarse)").matches && window.innerHeight <= 480);

    if (target) {
      target.focus({ preventScroll: true });
      const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
      if (compact || id !== "home") {
        if (id === "home") {
          window.scrollTo({ top: 0, behavior: reduced ? "instant" : "smooth" });
        } else {
          target.scrollIntoView({ behavior: reduced ? "instant" : "smooth" });
        }
      }
    }
  };

  const accuracyPct = health ? `${(health.accuracy * 100).toFixed(1)}%` : "85.3%";
  const aucStr = health ? health.roc_auc.toFixed(3) : "0.932";
  const eceStr = health ? health.ece.toFixed(4) : "0.0465";
  const patientsStr = health ? String(health.dataset_patients) : "918";

  return (
    <section id="top" className="hero-story" ref={trackRef}>
      <div className="hero-pin" id="home" tabIndex={-1}>
        <div className="hero-frame" ref={frameRef}>
          <BloodScene
            frameRef={frameRef}
            trackRef={trackRef}
            onProgress={onProgress}
            onReady={onReady}
            onError={onError}
            onContextLost={onContextLost}
          />

          <div className="hero-ui">
            <a
              href="#home"
              className="brand"
              aria-label="CardioLab — Home"
              onClick={(e) => handleNavClick(e, "#home")}
            >
              <BrandLogo />
              <span className="brand-name">CardioLab</span>
            </a>

            <div className="hero-intro">
              <nav className="hero-nav" aria-label="Primary navigation">
                {NAV_ITEMS.map((item) => (
                  <a
                    key={item.href}
                    href={item.href}
                    className={`nav-link${activeHref === item.href ? " is-current" : ""}`}
                    aria-current={activeHref === item.href ? "location" : undefined}
                    onClick={(e) => handleNavClick(e, item.href, item.path)}
                  >
                    {item.label}
                  </a>
                ))}
              </nav>

              <h1 className="hero-headline">
                <span>Science reveals what your</span>
                <span>heart says about your</span>
                <span>health.</span>
              </h1>
            </div>

            <aside className="sample-card" aria-label="Validated Model Snapshot">
              <h2 className="sample-title">
                <span>Clinical insights.</span>
                <span>A closer look at your</span>
                <span>cardiac profile.</span>
              </h2>

              <dl className="sample-metrics">
                <div>
                  <dt>Accuracy</dt>
                  <dd>
                    {accuracyPct}
                    <span className="unit">GB</span>
                  </dd>
                </div>
                <div>
                  <dt>ROC-AUC</dt>
                  <dd>
                    {aucStr}
                    <span className="unit">score</span>
                  </dd>
                </div>
                <div>
                  <dt>Calibration ECE</dt>
                  <dd>
                    {eceStr}
                    <span className="unit">10-bin</span>
                  </dd>
                </div>
                <div>
                  <dt>Cohort Size</dt>
                  <dd>
                    {patientsStr}
                    <span className="unit">pts</span>
                  </dd>
                </div>
              </dl>

              <div className="spectrum" aria-hidden="true">
                {bars.map((b) => (
                  <span
                    key={b.idx}
                    className={`spec-bar${b.peak ? " is-peak" : ""}`}
                    style={{
                      "--l0": b.l0,
                      "--l1": b.l1,
                      "--l2": b.l2,
                      "--l3": b.l3,
                      animationDuration: `${b.dur}s`,
                      animationDelay: `${b.delay}s`,
                    }}
                  />
                ))}
                <span className="spec-scan" />
              </div>
            </aside>

            <div className="hero-notes">
              <p>
                Every cardiac profile holds a story. We bring 13 clinical markers into focus,
                estimating coronary risk with transparent calibration.
              </p>
              <p>
                Validated across four multi-center cohorts using Gradient Boosting, calibrated
                for reliable probabilities.
              </p>
              <p>
                Better clinical conversations begin with clear, plain-language risk factors you
                can review before your visit.
              </p>
              <p className="note-contact">
                Research prototype for academic demonstration only — not a substitute for
                professional medical diagnosis.
              </p>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
