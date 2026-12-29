import { LOGO_PATHS } from "../lib/settings";

const FAQ_ITEMS = [
  {
    q: "Why does CardioLab use Gradient Boosting as the primary model?",
    a: "On the deduplicated 918-patient hold-out split, Gradient Boosting achieved the highest Accuracy (85.33%), highest ROC-AUC (0.9324), highest F1-Score (0.8732), and lowest Expected Calibration Error (0.0465). SVM and Logistic Regression remain available inside the Benchmarks section for side-by-side verification.",
  },
  {
    q: "How are missing or unknown clinical values handled?",
    a: "Any parameter marked Unknown is imputed dynamically using statistics fitted exclusively on the training split (median for continuous vitals, mode for categorical findings). The assessment card transparently lists every imputed value so clinicians know what was estimated.",
  },
  {
    q: "What does Calibration Error (ECE) tell a clinician?",
    a: "ECE measures how closely a predicted risk percentage matches actual observed frequency. Gradient Boosting's ECE of 0.0465 means its probabilities are well-aligned with reality — far better calibrated than Logistic Regression (0.2288).",
  },
  {
    q: "How are the plain-language risk factors computed?",
    a: "Each prediction computes exact TreeSHAP feature contributions on the backend and translates the top 4 drivers into clear clinical language (such as 'Asymptomatic chest pain' or 'ST depression') without exposing raw model jargon on the intake screen.",
  },
  {
    q: "Can CardioLab replace a physician or diagnostic angiogram?",
    a: "No. CardioLab is an academic research prototype demonstrating calibrated machine learning for cardiovascular decision support. Always review results alongside a licensed healthcare professional and confirmatory clinical testing.",
  },
];

export function FaqSection() {
  return (
    <section id="faq" className="faq-section" tabIndex={-1}>
      <h2 className="section-heading faq-heading">Before you review.</h2>
      <div className="faq-list">
        {FAQ_ITEMS.map((item, idx) => (
          <details key={idx} className="faq-item">
            <summary>
              <span>{item.q}</span>
              <span className="faq-plus" aria-hidden="true" />
            </summary>
            <p className="faq-answer section-copy">{item.a}</p>
          </details>
        ))}
      </div>
    </section>
  );
}

export function Footer({ navigate }) {
  const go = (e, path, hash = null) => {
    const isModified = e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0;
    if (isModified || !navigate) return;
    e.preventDefault();
    navigate(path, hash);
  };

  return (
    <footer className="site-footer no-print">
      <div className="footer-inner">
        <a
          href="/"
          className="footer-brand"
          aria-label="CardioLab — Back to home"
          onClick={(e) => go(e, "/")}
        >
          <svg
            width="24"
            height="24"
            viewBox="0 0 40 40"
            xmlns="http://www.w3.org/2000/svg"
            aria-hidden="true"
            style={{ filter: "brightness(0)" }}
          >
            {LOGO_PATHS.map((d, i) => (
              <path key={i} d={d} fill="#ffffff" />
            ))}
          </svg>
          <span className="footer-name">CardioLab</span>
        </a>

        <nav className="footer-links" aria-label="Footer navigation">
          <a href="/#about" onClick={(e) => go(e, "/", "about")}>About</a>
          <a href="/assess" onClick={(e) => go(e, "/assess")}>Assess</a>
          <a href="/#biomarkers" onClick={(e) => go(e, "/", "biomarkers")}>Markers</a>
          <a href="/benchmarks" onClick={(e) => go(e, "/benchmarks")}>Benchmarks</a>
          <a href="/#faq" onClick={(e) => go(e, "/", "faq")}>FAQ</a>
        </nav>
      </div>
    </footer>
  );
}
