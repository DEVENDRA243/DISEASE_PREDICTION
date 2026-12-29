import { useState } from "react";
import { ClinicalIcon } from "./ClinicalIcons";

const ARC_KEYS = ["thal", "slope", "cp", "trestbps", "oldpeak", "thalach", "ca"];
const STATIC_ARC = [
  { left: "10%", top: 235, rot: -45, op: 0.28 },
  { left: "22%", top: 105, rot: -30, op: 0.8 },
  { left: "36.5%", top: 24, rot: -14, op: 1 },
  { left: "51.5%", top: 0, rot: 1, op: 1 },
  { left: "66.5%", top: 34, rot: 15, op: 1 },
  { left: "80.5%", top: 125, rot: 30, op: 0.75 },
  { left: "92%", top: 265, rot: 45, op: 0.26 },
];

export default function BiomarkersSection({ parameters = [] }) {
  const [expanded, setExpanded] = useState(false);

  return (
    <section id="biomarkers" className="catalogue-section" tabIndex={-1}>
      <div className="catalogue-intro">
        <div className="arc-layer" aria-hidden="true">
          {ARC_KEYS.map((key, idx) => (
            <div
              key={key}
              className="arc-tile"
              style={{
                "--slot-delay": `${(-1.75 - 3.5 * idx).toFixed(2)}s`,
                "--static-left": STATIC_ARC[idx].left,
                "--static-top": `${STATIC_ARC[idx].top}px`,
                "--static-rot": `${STATIC_ARC[idx].rot}deg`,
                "--static-op": STATIC_ARC[idx].op,
              }}
            >
              <ClinicalIcon name={key} size={28} />
            </div>
          ))}
        </div>

        <p className="kicker">Clinical inputs</p>
        <h2 className="section-heading">
          <span>A closer look at</span>
          <span>your cardiac markers</span>
        </h2>
        <p className="catalogue-lead section-copy">
          CardioLab evaluates 13 standardized bedside, electrocardiographic, and stress-test
          parameters drawn from the combined multi-center heart disease dataset.
        </p>
      </div>

      <div className={`catalogue-grid${expanded ? " is-expanded" : ""}`}>
        {parameters.map((param, idx) => {
          const isPreview = idx >= 10;
          return (
            <article
              key={param.key}
              className={`bio-card${isPreview && !expanded ? " is-masked" : ""}`}
              inert={isPreview && !expanded ? "" : undefined}
            >
              <div className="bio-icon">
                <ClinicalIcon name={param.key} size={24} />
              </div>
              <div className="bio-meta">
                <h3>{param.name}</h3>
                <p>{param.description}</p>
              </div>
            </article>
          );
        })}
      </div>

      {parameters.length > 10 && (
        <button
          type="button"
          className="catalogue-toggle"
          aria-expanded={expanded}
          onClick={() => setExpanded((v) => !v)}
        >
          {expanded ? "Show fewer clinical markers" : "See all 13 clinical markers"}
        </button>
      )}
    </section>
  );
}
