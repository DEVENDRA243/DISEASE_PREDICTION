import { useEffect, useRef, useState } from "react";

const TILES = [
  {
    target: 918,
    unit: "patients\npooled",
    text: "Four real-world hospital cohorts combined from Cleveland, Hungary, Switzerland, and Long Beach VA.",
    readout: "01 / +0.42 −0.16",
    minWidth: "3ch",
  },
  {
    target: 4,
    unit: "medical\ncenters",
    text: "Deduplicated and evaluated on a strict 80/20 stratified hold-out split to eliminate patient leakage.",
    readout: "02 / +0.36 +0.08",
    minWidth: "1ch",
  },
  {
    target: 13,
    unit: "cardiac\nmarkers",
    text: "Bedside vitals, ECG morphology, and exercise stress findings scored by calibrated Gradient Boosting.",
    readout: "03 / −0.24 +0.51",
    minWidth: "2ch",
  },
];

export default function AboutSection({ cohort }) {
  const headingRef = useRef(null);
  const gridRef = useRef(null);
  const [headingVisible, setHeadingVisible] = useState(false);
  const [counts, setCounts] = useState(() => {
    const reduced =
      typeof window !== "undefined" &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    return reduced ? [cohort?.total_patients || 918, 4, 13] : [0, 0, 0];
  });

  const targets = [cohort?.total_patients || 918, 4, 13];

  useEffect(() => {
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (reduced) {
      setHeadingVisible(true);
      setCounts(targets);
      return;
    }

    const hEl = headingRef.current;
    const hObs = new IntersectionObserver(
      ([entry]) => {
        if (entry.intersectionRatio >= 0.25) setHeadingVisible(true);
        else if (!entry.isIntersecting) setHeadingVisible(false);
      },
      { threshold: [0, 0.25] }
    );
    if (hEl) hObs.observe(hEl);

    let rafId = 0;
    const runCountUp = () => {
      cancelAnimationFrame(rafId);
      const start = performance.now();
      const dur = 1400;
      const tick = (now) => {
        const t = Math.min(1, (now - start) / dur);
        const eased = 1 - (1 - t) * (1 - t);
        setCounts(targets.map((val) => (t < 1 ? Math.floor(val * eased) : val)));
        if (t < 1) rafId = requestAnimationFrame(tick);
      };
      rafId = requestAnimationFrame(tick);
    };

    const gEl = gridRef.current;
    const gObs = new IntersectionObserver(
      ([entry]) => {
        if (entry.intersectionRatio >= 0.25) runCountUp();
        else if (!entry.isIntersecting) {
          cancelAnimationFrame(rafId);
          setCounts([0, 0, 0]);
        }
      },
      { threshold: [0, 0.25] }
    );
    if (gEl) gObs.observe(gEl);

    return () => {
      hObs.disconnect();
      gObs.disconnect();
      cancelAnimationFrame(rafId);
    };
  }, [cohort?.total_patients]);

  return (
    <section id="about" className="about-section" tabIndex={-1}>
      <p className="kicker">About CardioLab</p>

      <h2
        ref={headingRef}
        className={`section-heading about-heading${headingVisible ? " is-revealed" : ""}`}
      >
        <span>We bring cardiovascular risk into focus, from the</span>
        <span>vitals you measure routinely to the stress markers</span>
        <span>clinicians review closely.</span>
      </h2>

      <div ref={gridRef} className="about-tiles">
        {TILES.map((tile, i) => (
          <article key={i} className={`about-tile${i === 0 ? " is-first" : ""}`}>
            <div className="tile-glow" aria-hidden="true" />
            <div className="tile-scan" aria-hidden="true">
              <div className="tile-ruler" />
              <div className="tile-crosshair">
                <span />
              </div>
              <div className="tile-sweep" />
              <div className="tile-readout">{tile.readout}</div>
            </div>

            <div className="tile-content">
              <div className="tile-stat">
                <span className="tile-num" style={{ minWidth: tile.minWidth }}>
                  {counts[i]}
                </span>
                <span className="tile-unit">{tile.unit}</span>
              </div>
              <p className="tile-copy section-copy">{tile.text}</p>
            </div>
          </article>
        ))}
      </div>
    </section>
  );
}
